"""MARS card application links for the ranking homepage."""

from __future__ import annotations

import re
from html import escape

TITLE = ("申请通道", "Application channels", "申請窓口", "신청 경로")
CHANNELS = (
    ("mars.vu", ("MARS 卡申请入口 A", "MARS Card Application A", "MARSカード申請窓口 A", "MARS 카드 신청 A")),
    ("marsredeem.com", ("MARS 卡申请入口 B", "MARS Card Application B", "MARSカード申請窓口 B", "MARS 카드 신청 B")),
)
LANGUAGES = ("zh", "en", "ja", "ko")
STYLES = """
<style>
.application-channels { margin: 21px 0 0; max-width: 470px; }
.application-channels h2 { margin: 0 0 9px; color: #b6c8d3; font-size: 13px;
  line-height: 1.4; font-weight: 650; letter-spacing: .03em; }
.application-channel-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.application-channel { display: flex; align-items: center; justify-content: space-between;
  gap: 10px; min-height: 55px; padding: 8px 12px; box-sizing: border-box;
  border: 1px solid #6b9eb448; border-radius: 9px; background: #101f2a;
  color: #edf7fb; text-decoration: none; line-height: 1.3; }
.application-channel:hover, .application-channel:focus-visible { color: #fff;
  border-color: #9bdcee; background: #182f3e; }
.application-channel:focus-visible { outline: 2px solid #9bdcee; outline-offset: 3px; }
.application-channel strong { display: block; font-size: 13px; font-weight: 650; }
.application-channel small { display: block; margin-top: 3px; color: #a4bdcb; font-size: 11px; }
.application-channel-arrow { color: #a8e9f4; font-size: 16px; }
.application-channels [data-application-lang] { display: none; }
html:lang(zh) .application-channels [data-application-lang="zh"],
html:lang(en) .application-channels [data-application-lang="en"],
html:lang(ja) .application-channels [data-application-lang="ja"],
html:lang(ko) .application-channels [data-application-lang="ko"] { display: inline; }
@media (max-width: 620px) {
  .application-channels { margin-top: 16px; max-width: 340px; }
  .application-channel-grid { grid-template-columns: 1fr; gap: 6px; }
  .application-channel { min-height: 49px; padding-block: 6px; }
}
</style>
"""


def localized(labels: tuple[str, ...]) -> str:
    return "".join(f'<span data-application-lang="{lang}">{escape(label)}</span>'
                   for lang, label in zip(LANGUAGES, labels))


def add_channels(page: str) -> str:
    links = "".join(
        f'<a class="application-channel" href="https://{domain}/" target="_blank" rel="noopener noreferrer">'
        f'<span><strong>{localized(labels)}</strong><small>{domain}</small></span>'
        '<span class="application-channel-arrow" aria-hidden="true">↗</span></a>'
        for domain, labels in CHANNELS
    )
    panel = (f'<section class="application-channels" aria-labelledby="application-channels-title">'
             f'<h2 id="application-channels-title">{localized(TITLE)}</h2>'
             f'<div class="application-channel-grid">{links}</div></section>')
    # Insert after the home-page actions, inside the existing hero copy.
    anchor = re.compile(r'(<div class="orbit-actions">(?:(?!</div>).)*</div>)(</div>)', re.DOTALL)
    page, count = anchor.subn(lambda match: match[1] + panel + match[2], page, count=1)
    if count != 1:
        raise ValueError("The live home page no longer has the expected top actions")
    return page.replace("</head>", STYLES + "</head>", 1)
