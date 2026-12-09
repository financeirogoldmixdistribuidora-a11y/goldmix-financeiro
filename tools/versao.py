#!/usr/bin/env python3
"""Carimba a versão em todos os imports (js/*.js e index.html) para o navegador não usar arquivo antigo do cache.
Uso: python3 tools/versao.py   (antes de cada commit)"""
import re, glob, time
v = time.strftime('%Y%m%d%H%M%S')
for f in glob.glob('js/*.js') + ['index.html']:
    s = open(f, encoding='utf-8').read()
    n = re.sub(r'((?:from|import)\s*\(?\s*["\'])(\./[\w-]+\.js|js/[\w-]+\.js)(\?v=\d+)?(["\'])', lambda m: f'{m[1]}{m[2]}?v={v}{m[4]}', s)
    n = re.sub(r'(src=["\'])(js/[\w-]+\.js)(\?v=\d+)?(["\'])', lambda m: f'{m[1]}{m[2]}?v={v}{m[4]}', n)
    n = re.sub(r'(href=["\'])(css/[\w-]+\.css)(\?v=\d+)?(["\'])', lambda m: f'{m[1]}{m[2]}?v={v}{m[4]}', n)
    if n != s: open(f, 'w', encoding='utf-8').write(n)
print('versão', v)
