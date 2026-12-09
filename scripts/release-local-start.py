"""Start the isolated app against the dedicated local Supabase stack."""
import os
import json
import sys
from pathlib import Path
root = Path(__file__).resolve().parents[1]
os.chdir(root)
# Next loads project env files automatically: refuse rather than risk real services.
if any(root.glob('.env.local')) or any(root.glob('.env.development*')) or (root / '.env').exists():
    raise SystemExit('Environment file present: review the test service configuration before starting.')
env = {k: os.environ[k] for k in ('PATH', 'HOME', 'TMPDIR', 'LANG') if k in os.environ}
config = json.loads((root / '.release-test/supabase/.env.local.status.json').read_text())
if config['API_URL'] != 'http://127.0.0.1:58321':
    raise SystemExit('Refusing non-local test services')
env.update({
    'NEXT_PUBLIC_SUPABASE_URL': config['API_URL'],
    'NEXT_PUBLIC_SUPABASE_ANON_KEY': config['ANON_KEY'],
    'NEXT_PUBLIC_APP_URL': 'http://127.0.0.1:3102',
    'NEXT_TELEMETRY_DISABLED': '1',
    'SUPABASE_SERVICE_ROLE_KEY': config['SERVICE_ROLE_KEY'],
    'AMIDA_LOCAL_RELEASE_TEST': '1',
})
if '--isolated-port' in sys.argv:
    env['AMIDA_ISOLATED_DEV'] = '1'
    env['NEXT_PUBLIC_APP_URL'] = 'http://127.0.0.1:31528'
if any(arg not in ('--stripe-test', '--ai-test', '--apple-test', '--isolated-port') for arg in sys.argv[1:]):
    raise SystemExit('Supported options: --stripe-test --ai-test --apple-test')
if '--apple-test' in sys.argv:
    path = root / '.release-test/.env.local.apple.json'
    if not path.is_file() or path.stat().st_mode & 0o077:
        raise SystemExit('Apple Sandbox configuration missing or not private to its owner')
    apple = json.loads(path.read_text())
    fields = {'APPLE_IAP_ENVIRONMENT', 'APPLE_IAP_BUNDLE_ID', 'APPLE_IAP_ROOT_CERTIFICATES_BASE64',
              'APPLE_IAP_ISSUER_ID', 'APPLE_IAP_KEY_ID', 'APPLE_IAP_PRIVATE_KEY'}
    if set(apple) != fields or not all(isinstance(value, str) and value.strip() for value in apple.values()):
        raise SystemExit('Incomplete Apple Sandbox configuration')
    if apple['APPLE_IAP_ENVIRONMENT'] != 'Sandbox' or apple['APPLE_IAP_BUNDLE_ID'] != 'com.babalisk.amida':
        raise SystemExit('Only the Amida Apple Sandbox configuration is allowed')
    env.update(apple)
if '--ai-test' in sys.argv:
    ai_path = root / '.release-test/.env.local.ai.json'
    if ai_path.stat().st_mode & 0o077:
        raise SystemExit('AI test configuration must be readable only by its owner')
    ai = json.loads(ai_path.read_text())
    if set(ai) != {'ANTHROPIC_API_KEY'} or not isinstance(ai['ANTHROPIC_API_KEY'], str) or not ai['ANTHROPIC_API_KEY'].startswith('sk-ant-'):
        raise SystemExit('Invalid AI test configuration')
    env.update(ai)
if '--stripe-test' in sys.argv:
    stripe = json.loads((root / '.release-test/.env.local.stripe.json').read_text())
    allowed = {'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'}
    for plan in ('PRO', 'TEAM'):
        for period in ('MONTHLY', 'YEARLY'):
            name = f'STRIPE_{plan}_{period}_PRICE_ID'
            allowed.update((name, f'NEXT_PUBLIC_{name}'))
    if 'STRIPE_TEAM_MAX_MONTHLY_PRICE_ID' in stripe:
        allowed.add('STRIPE_TEAM_MAX_MONTHLY_PRICE_ID')
    legacy = {key for key in stripe if key in ('STRIPE_PRO_LEGACY_PRICE_IDS', 'STRIPE_TEAM_LEGACY_PRICE_IDS')}
    if any(not all(value.startswith('price_') for value in stripe[key].split(',')) for key in legacy):
        raise SystemExit('Invalid legacy test price')
    if set(stripe) != allowed | legacy or not stripe['STRIPE_SECRET_KEY'].startswith('sk_test_') or not stripe['STRIPE_WEBHOOK_SECRET'].startswith('whsec_local_'):
        raise SystemExit('Refusing unverified/non-test Stripe configuration')
    if any(not stripe[key].startswith('price_') for key in allowed if key.endswith('_PRICE_ID')):
        raise SystemExit('Invalid Stripe test price')
    env.update(stripe)
os.execve(str((root / 'node_modules/.bin/next').resolve()),
          ['next', 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', '31528' if '--isolated-port' in sys.argv else '3102'], env)
