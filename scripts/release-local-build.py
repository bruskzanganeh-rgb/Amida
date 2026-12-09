"""Build the release candidate with scrubbed, local-only service settings; never deploy."""
import os
import json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
os.chdir(root)
for name in ('.env','.env.local','.env.production','.env.production.local'):
    if (root/name).exists():
        raise SystemExit('Refusing automatic environment-file loading during isolated build')
config=json.loads((root/'.release-test/supabase/.env.local.status.json').read_text())
if config['API_URL']!='http://127.0.0.1:58321':
    raise SystemExit('Refusing non-local build service configuration')
env={k:os.environ[k] for k in ('PATH','HOME','TMPDIR','LANG') if k in os.environ}
env.update(NEXT_PUBLIC_SUPABASE_URL=config['API_URL'],NEXT_PUBLIC_SUPABASE_ANON_KEY=config['ANON_KEY'],SUPABASE_SERVICE_ROLE_KEY=config['SERVICE_ROLE_KEY'],NEXT_PUBLIC_APP_URL='http://127.0.0.1:3102',AMIDA_LOCAL_RELEASE_TEST='1',NEXT_TELEMETRY_DISABLED='1')
os.execve(str((root/'node_modules/.bin/next').resolve()),['next','build','--webpack'],env)
