"""One-MARS ordinary burn estimate at the same confirmed block as the report."""
from __future__ import annotations

import re

from node_preview.chain import POWER_CONTRACT, RPC, quantity, words
from node_preview.emission import BLOCKS_PER_DAY, WEI_PER_TOKEN, sum_block_rewards_wei

_FIELDS = {'block', 'block_hash', 'total', 'power', 'pool_wei', 'paused'}


def validate_quote(quote: dict, meta: dict) -> None:
    node = meta['node_preview']
    if (not isinstance(quote, dict) or set(quote) != _FIELDS
            or type(quote['block']) is not int or quote['block'] != node['source_block']
            or quote['block_hash'] != node['source_block_hash']
            or type(quote['paused']) is not bool
            or quote['total'] != str(meta['network_total_power'])
            or not all(isinstance(quote[k], str) and re.fullmatch('[1-9][0-9]{0,77}', quote[k])
                       for k in ('total', 'power', 'pool_wei'))):
        raise ValueError('Invalid or mismatched one-MARS burn quote')
    denominator = int(quote['pool_wei']) - WEI_PER_TOKEN
    numerator = int(quote['total']) * WEI_PER_TOKEN
    if denominator <= 0 or int(quote['power']) != (numerator + denominator - 1) // denominator:
        raise ValueError('One-MARS burn quote differs from the emission model')


def read_quote(rpc: RPC, meta: dict) -> dict:
    node = meta['node_preview']
    height = node['source_block']
    tag = hex(height)

    def call(selector: str, argument: int | None = None):
        data = selector if argument is None else selector + format(argument, '064x')
        return 'eth_call', [{'to': POWER_CONTRACT, 'data': data}, tag]

    chain, block, total, days, share, event, paused, power = rpc.batch([
        ('eth_chainId', []), ('eth_getBlockByNumber', [tag, False]),
        call('0xdb3ad22c'),  # totalPower()
        call('0x6d1ba988'),  # powerCalculationDays()
        call('0xda34c1ca'),  # USER_ALLOCATION_PERCENT()
        call('0x69e005b0'),  # getChristmasInfo()
        call('0x5c975abb'),  # paused()
        call('0xe2475cda', WEI_PER_TOKEN),  # calculatePowerFromBurn(uint256)
    ])
    RPC.validate_block(block, height)
    if (quantity(chain) != 890 or block['hash'] != node['source_block_hash']
            or quantity(block['timestamp']) != node['source_block_timestamp']):
        raise ValueError('Unexpected chain or burn quote block')
    days, share, paused = (words(value, 1)[0] for value in (days, share, paused))
    active = words(event, 3)[0]
    if not (1 <= days <= 365 and 1 <= share <= 100 and active in (0, 1) and paused in (0, 1)):
        raise ValueError('Unexpected ordinary burn parameters')
    # The contract prices ordinary burns even when the Equation disables execution.
    # Start at the next block, splitting the projection at any halving boundary.
    pool = sum_block_rewards_wei(height + 1, days * BLOCKS_PER_DAY) * share // 100
    quote = dict(block=height, block_hash=block['hash'], total=str(words(total, 1)[0]),
                 power=str(words(power, 1)[0]), pool_wei=str(pool), paused=bool(active or paused))
    validate_quote(quote, meta)
    return quote
