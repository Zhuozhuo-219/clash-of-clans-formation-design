"""Chromium UI regression test using an inline test bundle.
This environment may block file/http navigations in headless browsers; tests load
an equivalent temporary script bundle via page.set_content. Production remains ES Modules.
"""
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import re,os,shutil,time
from playwright.sync_api import expect, sync_playwright
ROOT=Path(__file__).resolve().parents[1]

def bundled_test_html():
    h=(ROOT/'index.html').read_text(encoding='utf-8')
    css=(ROOT/'src/styles.css').read_text(encoding='utf-8')
    h=h.replace('<script type="module" src="./src/workbench.mjs"></script>','')
    h=h.replace('<link rel="stylesheet" href="./src/styles.css">','<style>'+css+'</style>')
    scripts=[ROOT/'src/topology.mjs',ROOT/'src/catalog.generated.mjs',ROOT/'src/fill-engine.mjs',ROOT/'src/layout-contract.mjs',ROOT/'src/samples.mjs',ROOT/'src/main.js']
    codes=[]
    for f in scripts:
        s=f.read_text(encoding='utf-8')
        s=re.sub(r'^import .*?;\s*$', '',s,flags=re.M)
        s=re.sub(r'^export (const|function|class) ',r'\1 ',s,flags=re.M)
        s=re.sub(r'^export \{[^;]+;\s*$', '',s,flags=re.M)
        codes.append(s)
    h=h.replace('<script type="module" src="./src/main.js"></script>','<script>\n'+'\n'.join(codes[:1])+ '\nconst T={GRID,key,boundsCheck,placementCheck,deploymentMask,boundaryEdges,deploymentStatus,allowedRegions,stats,validateLayout};\n'+'\n'.join(codes[1:])+'\n</script>')
    assert 'type="module"' not in h
    return h

def screenshot(page, name):
    directory = os.environ.get('SCREENSHOT_DIR')
    if directory:
        target = Path(directory)
        target.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=target / name, full_page=True)

class QuietStaticHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

def check_skeleton_panel(browser):
    handler = partial(QuietStaticHandler, directory=ROOT)
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            for width, height in [(1440, 900), (390, 844)]:
                page = browser.new_page(viewport={'width': width, 'height': height})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(f'http://127.0.0.1:{server.server_port}/')
                layout = page.locator('#layout-tab')
                skeleton = page.locator('#skeleton-tab')
                layout_stats = page.locator('#stat').inner_text()
                layout.press('ArrowRight')
                expect(skeleton).to_have_attribute('aria-selected', 'true')
                expect(page.locator('#layout-actions')).to_be_hidden()
                stats = page.locator('#skeleton-stats')
                expect(stats).to_contain_text('墙格')
                assert page.evaluate('document.documentElement.scrollWidth === innerWidth')

                walls = page.locator('#skeleton-walls')
                original = walls.get_attribute('d')
                assert original.count('M') == int(re.search(r'墙格 (\d+)', stats.inner_text()).group(1))
                frame = page.locator('#skeleton-map')
                projection = frame.get_attribute('transform')
                assert frame.evaluate('''frame => {
                    const matrix = frame.transform.baseVal.getItem(0).matrix;
                    const corners = [[0,0], [44,0], [0,44], [44,44]].map(([x,y]) => new DOMPoint(x,y).matrixTransform(matrix));
                    return corners.slice(1).every(point => point.y > corners[0].y) &&
                        corners[1].x > 0 && corners[2].x < 0 && Math.abs(matrix.a - matrix.b) < 1e-9;
                }''')
                page.get_by_role('button', name='俯视', exact=True).click()
                expect(frame).to_have_attribute('transform', 'matrix(1 0 0 1 0 0)')
                expect(walls).to_have_attribute('d', original)
                page.get_by_role('button', name='45° 菱形').click()
                expect(frame).to_have_attribute('transform', projection)
                screenshot(page, f'th19-skeleton-{width}.png')

                page.locator('#skeleton-preset').select_option('open')
                expect(walls).not_to_have_attribute('d', original)
                expect(page.locator('#skeleton-openness')).to_have_value('1')
                open_walls = walls.get_attribute('d')
                page.locator('#skeleton-openness').press('Home')
                expect(page.locator('output[for="skeleton-openness"]')).to_have_text('0.00')
                expect(walls).not_to_have_attribute('d', open_walls)
                seed = page.get_by_label('随机种子')
                previous = walls.get_attribute('d')
                seed.fill('12345')
                expect(walls).not_to_have_attribute('d', previous)
                previous = walls.get_attribute('d')
                page.get_by_label('城墙段数上限').fill('0')
                expect(page.locator('#skeleton-feedback')).to_contain_text('上次有效')
                expect(walls).to_have_attribute('d', previous)
                page.get_by_label('城墙段数上限').fill('350')
                expect(page.locator('#skeleton-feedback')).not_to_contain_text('上次有效')

                skeleton.press('ArrowLeft')
                expect(page.locator('#layout-actions')).to_be_visible()
                expect(page.locator('#stat')).to_have_text(layout_stats)
                page.locator('#skeleton-tab').click()
                expect(seed).to_have_value('12345')
                expect(walls).to_have_attribute('d', previous)
                assert not errors, errors
                page.close()
                print(f'PASS TH19 {width}x{height}, live options, 45° origin, valid preview and tab isolation')
        finally:
            server.shutdown()

with sync_playwright() as playwright:
    browser_executable=os.environ.get('BROWSER_PATH') or shutil.which('chromium') or shutil.which('google-chrome')
    browser=playwright.chromium.launch(executable_path=browser_executable,headless=True,args=['--no-sandbox'])
    html=bundled_test_html()
    for width,height in [(1440,900),(1100,700),(390,844)]:
        page=browser.new_page(viewport={'width':width,'height':height})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('dialog',lambda dialog:dialog.accept())
        page.set_content(html,wait_until='load')
        page.wait_for_function("document.querySelector('#stat').textContent.includes('对象 ')")
        def size():return page.evaluate('''() => ({ scroll:document.documentElement.scrollHeight,canvas:document.querySelector('canvas').getBoundingClientRect().height, inline:document.querySelector('canvas').style.height })''')
        before=size();time.sleep(.6);after=size()
        assert abs(before['scroll']-after['scroll'])<=1,(width,height,before,after)
        assert after['inline']=='',after
        assert not errors,errors
        page.locator('#draftExample').click()
        assert '草案通过校验' in page.locator('#draftReport').inner_text()
        page.locator('#applyDraft').click()
        assert '对象 15 个' in page.locator('#stat').inner_text(),page.locator('#stat').inner_text()
        page.locator('#draftInput').fill('{"format":"coc-th18-draft-v1","placements":[{"id":"army_camp","x":0,"y":0},{"id":"town_hall","x":2,"y":2}]}')
        page.locator('#checkDraft').click()
        assert '校验未通过' in page.locator('#draftReport').inner_text()
        page.locator('#applyDraft').click()
        assert '对象 15 个' in page.locator('#stat').inner_text()
        page.locator('#groups [data-group="all"]').click()
        page.locator('#search').fill('兵营')
        assert any('4×4' in text for text in page.locator('#picker option').all_text_contents())
        page.locator('[data-view="top"]').click()
        assert page.locator('[data-view="top"]').get_attribute('class')=='view active'
        page.locator('[data-view="iso"]').click()
        if width==1440:screenshot(page, 'th18-editor.png')
        page.close()
        print(f'PASS {width}x{height}, stable {after["scroll"]}px, draft+validation+view controls')
    check_skeleton_panel(browser)
    browser.close()
