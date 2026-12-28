"""AT-09/10. Synthetic keyboard-only login on a disposable local stack."""
import os
import secrets
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

base = os.getenv('UI_BASE', 'http://localhost:8080')
if urlparse(base).hostname not in ('localhost', '127.0.0.1'):
    raise SystemExit('Use a local stack with an allowed browser origin.')
account = {'email': secrets.token_hex(8) + '@example.test',
           'password': secrets.token_hex(20) + 'Az!', 'displayName': 'Keyboard'}
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME', '/usr/bin/chromium'))
    print('Chromium', browser.version)
    page = browser.new_page(viewport={'width': 360, 'height': 800})
    response = page.request.post(base + '/api/auth/register', data=account, headers={'Origin': base})
    if response.status != 201:
        raise RuntimeError(f'Fixture registration failed ({response.status})')
    page.context.clear_cookies()
    page.add_init_script("""if (location.pathname === '/login') {
        localStorage.setItem('room_transcript_v1:poison:demo', '<img src=x onerror="window.executed=true">');
    }""")
    page.goto(base + '/login')
    page.wait_for_selector('input[type=email]')
    page.wait_for_function("localStorage.getItem('room_transcript_v1:poison:demo') === null")

    def focus(selector):
        for _ in range(30):
            if page.evaluate('s => document.activeElement.matches(s)', selector):
                return
            page.keyboard.press('Tab')
        raise RuntimeError('Cannot reach ' + selector)

    for field in ['email', 'password']:
        focus('input[type=' + field + ']')
        page.keyboard.type(account[field])
    page.keyboard.press('Enter')
    page.wait_for_url('**/dashboard', timeout=15000)
    page.wait_for_selector('main')
    if page.evaluate('window.executed || document.documentElement.scrollWidth > innerWidth'):
        raise RuntimeError('Unexpected script execution or horizontal overflow')
    if page.evaluate("Object.keys(localStorage).some(k => /token/i.test(k))"):
        raise RuntimeError('Unexpected localStorage token key')
    print('PASS: poisoned cache removed, keyboard sign-in reached dashboard at 360px without horizontal overflow.')
    browser.close()
