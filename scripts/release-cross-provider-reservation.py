"""Verify competing checkout reservations on two independent local database connections."""
from concurrent.futures import ThreadPoolExecutor
from subprocess import run
from threading import Barrier
from uuid import uuid4

PSQL = ['/opt/homebrew/opt/libpq/bin/psql', 'postgresql://postgres:postgres@127.0.0.1:58322/postgres',
        '-X', '-qAt', '-v', 'ON_ERROR_STOP=1']
user = uuid4()

def sql(statement):
    return run([*PSQL, '-c', statement], text=True, capture_output=True, check=True).stdout.strip()

def request(operation, token, provider):
    return sql(f"SET ROLE service_role; SELECT public.{operation}_subscription_purchase('{user}','{token}','{provider}');") == 't'

sql(f"INSERT INTO auth.users(id,email) VALUES ('{user}','billing-race-{user}@example.invalid')")
try:
    for _ in range(10):
        attempts = [(uuid4(), 'apple'), (uuid4(), 'stripe')]
        start = Barrier(2)
        def reserve(attempt):
            start.wait()
            return request('reserve', *attempt)

        with ThreadPoolExecutor(2) as pool:
            result = list(pool.map(reserve, attempts))
        assert result.count(True) == 1
        winner, loser = attempts[result.index(True)], attempts[result.index(False)]
        assert request('reserve', *winner)
        assert not request('release', *loser)
        assert not request('reserve', *loser)
        assert request('release', *winner)
        assert request('reserve', *loser)
        assert not request('release', *winner)
        assert request('release', *loser)
    print('PASS: 10 concurrent Apple/Stripe starts, one winner per account; retry, late callback and subsequent purchase verified')
    prepared, replacement = uuid4(), uuid4()
    def prepare(token):
        return sql(f"SET ROLE service_role; SELECT public.claim_subscription_purchase('{user}','{token}','apple',true)") == 't'
    assert prepare(prepared)
    assert not request('reserve', replacement, 'stripe')
    sql(f"UPDATE public.subscription_purchase_attempts SET prepare_until=now()-interval '1 second' WHERE user_id='{user}'")
    assert not request('activate', prepared, 'apple')
    assert request('reserve', replacement, 'stripe')
    assert not request('release', prepared, 'apple')
    assert request('release', replacement, 'stripe')
    assert prepare(prepared)
    assert request('activate', prepared, 'apple')
    sql(f"UPDATE public.subscription_purchase_attempts SET started_at=now()-interval '2 days' WHERE user_id='{user}'")
    assert not request('reserve', replacement, 'stripe')
    assert request('release', prepared, 'apple')
    print('PASS: abandoned preparation expires; delayed activation rejected; active Apple approval stays protected')
finally:
    sql(f"DELETE FROM auth.users WHERE id='{user}' AND email='billing-race-{user}@example.invalid'")
