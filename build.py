#!/usr/bin/env python3
"""Builds index.html: the game page wrapped as a normal web page, with the online-play adapter in place of the claude.ai runtime."""
import pathlib
here = pathlib.Path(__file__).parent
page = (here / 'game.html').read_text(encoding='utf8')
adapter = (here / 'adapter.js').read_text(encoding='utf8')
head, rest = page.split('<style>', 1)   # <title>, metas and the font link come first in the page source
out = ('<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n'
       '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
       + head +
       '<style>:root{padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}</style>\n'
       '<script src="https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js"></script>\n'
       '<script>\n' + adapter + '</script>\n</head>\n<body>\n<style>' + rest + '\n</body>\n</html>\n')
(here / 'index.html').write_text(out, encoding='utf8')
print('wrote', here / 'index.html', len(out), 'bytes')
