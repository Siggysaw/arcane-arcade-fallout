"""Dev tool, step 1 of regenerating the Rulebook compendium (step 2: compile_rulebook.mjs).

Convert the Arcane Arcade Fallout TTRPG v2.1 single-file HTML book into Foundry journal data.

Outputs (under OUT):
  assets/rulebook/*.webp           illustrations extracted from data: URIs
  assets/fonts/iosevka/*.woff2     the book's embedded Iosevka subset
  css/rulebook.css                 the book's content CSS, scoped under .aaf-rulebook.aaf-rb
  packs-src/rulebook/*.json        JournalEntry source for foundryvtt-cli compilePack
"""
import base64, hashlib, json, os, re, sys
from bs4 import BeautifulSoup
import tinycss2

SRC = sys.argv[1]
OUT = sys.argv[2]
SYSTEM_ID = 'arcane-arcade-fallout'
PACK = 'rulebook'
ART_DIR = 'assets/rulebook'
FONT_DIR = 'assets/fonts/iosevka'
PREFIX = '.aaf-rulebook.aaf-rb'

html = open(SRC, encoding='utf-8').read()
soup = BeautifulSoup(html, 'lxml')
main = soup.find('main')


def fid(*parts):
    """Deterministic 16-char Foundry id."""
    h = hashlib.sha1('|'.join(parts).encode()).digest()
    alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    return ''.join(alphabet[b % 62] for b in h[:16])


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')


os.makedirs(os.path.join(OUT, ART_DIR), exist_ok=True)
os.makedirs(os.path.join(OUT, FONT_DIR), exist_ok=True)
os.makedirs(os.path.join(OUT, 'css'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'packs-src', PACK), exist_ok=True)

# ---------------------------------------------------------------------------------------------- pages
sections = [c for c in main.children if getattr(c, 'name', None) == 'section']
trailing = [c for c in main.children if getattr(c, 'name', None) == 'p']  # closing epigraph

ENTRY_ID = fid('aaf-rulebook-entry')
pages = []
id_to_page = {}
chapter_no = 0
for i, sec in enumerate(sections):
    is_cover = 'title-page' in sec.get('class', [])
    if not is_cover:
        chapter_no += 1
    heading = sec.find(['h2'])
    name = 'Cover' if is_cover else heading.get_text(' ', strip=True)
    page_id = fid('aaf-rulebook-page', sec['id'])
    pages.append({'sec': sec, 'name': name, 'id': page_id, 'chapter': chapter_no, 'cover': is_cover})
    id_to_page[sec['id']] = page_id
    for el in sec.find_all(id=True):
        id_to_page[el['id']] = page_id

# ---------------------------------------------------------------------------------------------- art
art_count = 0
for art in main.select('.art'):
    style = art.get('style', '')
    m = re.search(r'--art:url\((?:"|\')?data:image/(\w+);base64,([^"\')]+)', style)
    if not m:
        continue
    ext, data = m.group(1), m.group(2)
    label = art.get('aria-label', 'art').replace('Illustration for ', '')
    fname = f'{slug(label)}.{ext}'
    with open(os.path.join(OUT, ART_DIR, fname), 'wb') as fh:
        fh.write(base64.b64decode(data))
    art_count += 1
    url = f'systems/{SYSTEM_ID}/{ART_DIR}/{fname}'
    rest = re.sub(r'--art:url\([^)]*\);?', '', style).strip().strip(';')
    # mask-image in the inline style itself: a relative url() there resolves against the page,
    # not against css/rulebook.css (which is what would happen through a custom property).
    art['style'] = f'-webkit-mask-image:url("{url}");mask-image:url("{url}")' + (f';{rest}' if rest else '')

# ---------------------------------------------------------------------------------------------- links / buttons
for page in pages:
    for a in page['sec'].find_all('a', href=True):
        href = a['href']
        if not href.startswith('#'):
            continue
        target = href[1:]
        target_page = id_to_page.get(target)
        if target_page and target_page != page['id']:
            a['data-rb-page'] = target_page

# ---------------------------------------------------------------------------------------------- page html
def page_html(page):
    sec = page['sec']
    style = ''
    if not page['cover']:
        # Chapters are numbered by a CSS counter; each page starts it where its chapter falls.
        style = f' style="counter-reset:rb-chapter {page["chapter"] - 1}"'
    body = str(sec)
    if page is pages[-1]:
        body += ''.join(str(p) for p in trailing)
    return f'<div class="aaf-rulebook aaf-rb"{style}>{body}</div>'


now = 1796300000000
entry = {
    '_id': ENTRY_ID,
    '_key': f'!journal!{ENTRY_ID}',
    'name': 'Fallout TTRPG Rulebook (v2.1)',
    'folder': None,
    'categories': [],
    'sort': 0,
    'ownership': {'default': 2},
    'flags': {SYSTEM_ID: {'rulebook': True}},
    '_stats': {'coreVersion': '13.348', 'systemId': SYSTEM_ID, 'systemVersion': '0.2.26',
               'createdTime': now, 'modifiedTime': now, 'lastModifiedBy': None},
    'pages': [],
}
for n, page in enumerate(pages):
    entry['pages'].append({
        '_id': page['id'],
        '_key': f'!journal.pages!{ENTRY_ID}.{page["id"]}',
        'name': page['name'],
        'type': 'text',
        'title': {'show': False, 'level': 1},
        'image': {},
        'text': {'format': 1, 'content': page_html(page)},
        'video': {'controls': True, 'volume': 0.5},
        'src': None,
        'system': {},
        'sort': (n + 1) * 100000,
        'ownership': {'default': -1},
        'flags': {},
        'category': None,
        '_stats': entry['_stats'],
    })
with open(os.path.join(OUT, 'packs-src', PACK, 'rulebook.json'), 'w', encoding='utf-8') as fh:
    json.dump(entry, fh, ensure_ascii=False)

# ---------------------------------------------------------------------------------------------- fonts + css
css_text = re.search(r'<style[^>]*>(.*?)</style>', html, re.S).group(1)
font_files = []


def save_font(match_rule):
    pass


rules = tinycss2.parse_stylesheet(css_text, skip_comments=True, skip_whitespace=True)

# Selectors that belong to the web page's own interface, not the book's content.
CHROME = re.compile(r'(^|[\s>+~,(])(body|html|\.layout|#progress|\.side\b|\.side-|#search|\.toc|#toc|#results|\.toc-|#locbar|\.loc|\.crumbs|#open-menu|#close-menu|\.menu-button|\.close-button|#to-top|\.area-toggle|\.fold-toggle|\.theme-toggle|#book-fold|button\b|::-webkit-scrollbar|::selection|:focus-visible|mark\b|mark\.)')


def split_top_commas(sel):
    out, depth, cur = [], 0, ''
    for ch in sel:
        if ch in '([':
            depth += 1
        elif ch in ')]':
            depth -= 1
        if ch == ',' and depth == 0:
            out.append(cur)
            cur = ''
        else:
            cur += ch
    out.append(cur)
    return [s.strip() for s in out if s.strip()]


def scope_selector(sel):
    sel = sel.strip()
    if sel.startswith(':root[data-theme'):
        return None  # light theme: Foundry journal keeps the book's default dark palette
    if sel == ':root':
        return PREFIX
    if sel == 'main':
        return None  # the web page's column; BASE gives the wrapper its own padding
    if CHROME.search(sel):
        return None
    if sel == '*':
        return f'{PREFIX}, {PREFIX} *'
    if sel.startswith('main>') or sel.startswith('main >'):
        return PREFIX + '>' + sel.split('>', 1)[1].strip()
    if sel.startswith('main '):
        return f'{PREFIX} {sel[5:].strip()}'
    return f'{PREFIX} {sel}'


def rename_vars(text):
    # Namespace the book's custom properties so they can't collide with Foundry's.
    text = re.sub(r'--(?!rb-)([a-zA-Z][\w-]*)', r'--rb-\1', text)
    text = text.replace('counter-reset:chapter', 'counter-reset:rb-chapter') \
               .replace('counter-increment:chapter', 'counter-increment:rb-chapter') \
               .replace('counter(chapter', 'counter(rb-chapter')
    return text


def fix_decls(text):
    text = rename_vars(text)
    # The title page filled the first browser screen; in a journal window a fixed height reads better.
    text = text.replace('min-height:calc(100vh - 48px)', 'min-height:460px')
    # Links landed below the website's location bar; there is none here.
    text = text.replace('scroll-margin-top:52px', 'scroll-margin-top:8px')
    # Art: the mask image now comes from the element's inline style, so only size/position here.
    text = re.sub(r'-webkit-mask:var\(--rb-art\) center/contain no-repeat;mask:var\(--rb-art\) center/contain no-repeat',
                  '-webkit-mask-position:center;mask-position:center;-webkit-mask-size:contain;mask-size:contain;'
                  '-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat', text)
    return text


out_rules = []
font_n = 0
for rule in rules:
    if rule.type == 'at-rule' and rule.lower_at_keyword == 'font-face':
        body = tinycss2.serialize(rule.content)
        m = re.search(r'url\(data:font/woff2;base64,([^)]+)\)', body)
        weight = re.search(r'font-weight:(\d+)', body).group(1)
        style = re.search(r'font-style:(\w+)', body).group(1)
        fname = f'iosevka-{weight}{"-italic" if style == "italic" else ""}.woff2'
        with open(os.path.join(OUT, FONT_DIR, fname), 'wb') as fh:
            fh.write(base64.b64decode(m.group(1)))
        font_files.append(fname)
        body = body.replace(m.group(0), f'url("../{FONT_DIR}/{fname}")')
        # Own family name so the system font stack and other modules aren't affected.
        body = body.replace('"Iosevka"', '"AAF Rulebook Iosevka"')
        out_rules.append('@font-face{' + body.strip() + '}')
        continue
    if rule.type == 'at-rule' and rule.lower_at_keyword == 'keyframes':
        name = tinycss2.serialize(rule.prelude).strip()
        out_rules.append(f'@keyframes rb-{name}{{{rename_vars(tinycss2.serialize(rule.content))}}}')
        continue
    if rule.type == 'at-rule' and rule.lower_at_keyword in ('media', 'supports'):
        prelude = tinycss2.serialize(rule.prelude).strip()
        if 'webkit-scrollbar' in prelude:
            continue
        inner = tinycss2.parse_rule_list(rule.content, skip_comments=True, skip_whitespace=True)
        kept = []
        for r in inner:
            if r.type != 'qualified-rule':
                continue
            sels = [scope_selector(s) for s in split_top_commas(tinycss2.serialize(r.prelude))]
            sels = [s for s in sels if s]
            if sels:
                kept.append(', '.join(sels) + '{' + fix_decls(tinycss2.serialize(r.content)).strip() + '}')
        if kept:
            out_rules.append(f'@{rule.lower_at_keyword} {prelude}{{\n  ' + '\n  '.join(kept) + '\n}')
        continue
    if rule.type != 'qualified-rule':
        continue
    sels = [scope_selector(s) for s in split_top_commas(tinycss2.serialize(rule.prelude))]
    sels = [s for s in sels if s]
    if not sels:
        continue
    decls = fix_decls(tinycss2.serialize(rule.content)).strip()
    decls = decls.replace('animation:landed', 'animation:rb-landed')
    decls = decls.replace('Iosevka,', '"AAF Rulebook Iosevka",')
    out_rules.append(', '.join(sels) + '{' + decls + '}')

HEADER = '''/* ============================================================================================
   Fallout TTRPG Rulebook (v2.1) journal — the book's own stylesheet, scoped for Foundry.
   Generated from arcane-arcade-fallout-ttrpgv2.1.html: content rules only (the web page's sidebar,
   search and location bar are not used), every selector scoped under .aaf-rulebook.aaf-rb, custom
   properties renamed --rb-*, the dark palette only. Pages: packs/rulebook. Behaviour:
   module/helpers/rulebook-journal.mjs.
   Iosevka subset: SIL Open Font License 1.1, Copyright (c) 2015-2026 Renzhi Li (Belleve Invis).
   ============================================================================================ */
'''

# The book's own page: the background, text colour and font the web page put on <body>.
BASE = f'''
/* Page: what the book set on <body>, now on the journal page's wrapper */
{PREFIX}{{background:var(--rb-bg);color:var(--rb-text);font:var(--rb-body-size)/1.62 var(--rb-font);padding:4px 28px 40px 52px;counter-reset:rb-chapter;display:flow-root}}
{PREFIX} .visually-hidden{{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}}
{PREFIX} ::selection{{background:var(--rb-mark);color:var(--rb-on-accent)}}

/* Foundry's journal styles for headings, tables, links and lists would otherwise show through */
{PREFIX} :is(h1,h2,h3,h4,h5,h6){{font-family:var(--rb-font);border:0;margin:0;padding:0;text-shadow:none;font-weight:700;overflow:visible}}
{PREFIX} :is(p,li,dd,dt,td,th,summary,span,b,i,em,strong,a,dl,ul,ol,table,details,section){{font-family:inherit}}
{PREFIX} table{{border:0;margin:0;background:transparent;text-shadow:none}}
{PREFIX} :is(thead,tbody,tr){{background:transparent;border:0;text-shadow:none}}
/* Foundry zebra-stripes journal table rows; the book shades cells instead, so rows stay clear */
{PREFIX} tr{{background:transparent !important}}
{PREFIX} :is(th,td){{text-shadow:none}}
{PREFIX} a{{text-shadow:none;background:none;border:0;padding:0}}
{PREFIX} a:hover{{text-shadow:none}}
{PREFIX} button{{margin:0;padding:0;border:0;border-radius:0;background:none;color:inherit;font:inherit;cursor:pointer;line-height:inherit;width:auto;height:auto;box-shadow:none}}
{PREFIX} :focus-visible{{outline:1px solid var(--rb-accent);outline-offset:2px}}
{PREFIX} mark{{background:var(--rb-mark);color:var(--rb-on-accent)}}
{PREFIX} img{{border:0}}
{PREFIX} summary h2{{font-size:1.9rem;line-height:1.05}}
'''

css_out = HEADER + '\n'.join(out_rules[:5]) + '\n' + BASE + '\n'.join(out_rules[5:]) + '\n'
# The palette rule (first qualified rule after the fonts) must come before BASE uses it; order is fine either way
# since custom properties resolve at computed-value time.
css_out = css_out.replace('color-scheme:dark;', 'color-scheme:dark;')
with open(os.path.join(OUT, 'css', 'rulebook.css'), 'w', encoding='utf-8') as fh:
    fh.write(css_out)

print(json.dumps({
    'pages': [(p['name'], p['id']) for p in pages],
    'entry': ENTRY_ID,
    'art': art_count,
    'fonts': font_files,
    'css_bytes': len(css_out),
    'json_bytes': os.path.getsize(os.path.join(OUT, 'packs-src', PACK, 'rulebook.json')),
}, indent=1))
