"""Loads the sample people and steps into a board, forms groups, and checks every rank against a separate calculation.
Usage: python3 test/scores.py            (local server only: it resets the board)"""
import json, openpyxl, random, urllib.request, pathlib, urllib.error
B, A, J = 'http://127.0.0.1:8803', 'local-admin', 'localtest'
here = pathlib.Path(__file__).parent
def post(path, key, body, cid=''):
    q = urllib.request.Request(B + path, json.dumps(body).encode(), {'x-key': key, 'x-client': cid, 'content-type': 'application/json'})
    try: return json.load(urllib.request.urlopen(q))
    except urllib.error.HTTPError as e: return json.load(e)
adm = lambda w, b={}: post('/api/admin/' + w, A, b)
get = lambda p: json.load(urllib.request.urlopen(urllib.request.Request(B + p, headers={'x-key': J, 'x-client': 'score-test-device-1'})))
band = lambda a: 0 if a <= 25 else 1 if a <= 35 else 2 if a <= 45 else 3
people = list(openpyxl.load_workbook(here.parent / 'sample-100-employees.xlsx').active.values)[1:]
raw = {r[0]: list(r[2 + 10:2 + 38]) for r in list(openpyxl.load_workbook(here / 'sample-steps.xlsx').active.values)[1:]}
random.seed(3)
for v in raw.values():  # some very long days, to check that only 20,000 of them count
    for i in random.sample(range(28), 4): v[i] = random.randint(20001, 60000)
CAP = 20000; steps = {e: [min(x, CAP) for x in v] for e, v in raw.items()}
adm('reset'); adm('nosteps')
s = adm('roster', {'people': [dict(emp=e, name=n, dept=fn, bu=bu, loc=loc, desig=t, age=band(a), gender=g[0], email=em, mobile=str(mob)) for e, n, a, g, t, c, bu, fn, loc, em, mob in people]})
assert s['contacts'] == {'mobile': 100, 'email': 100} and not any('mobile' in p or 'email' in p for p in s['people']), 'contact details are counted, never listed'
random.seed(1); made = []
for senior, many in ((1, 8), (0, 12)):
    pool = [p for p in s['people'] if p['senior'] == senior]; random.shuffle(pool)
    women = [p for p in pool if p['gender'] == 'F'][:many]; rest = [p for p in pool if p not in women]  # every group needs a woman
    for k in range(many):
        cid = f'score-test-device-{senior}{k:02}'
        for slot, p in enumerate([rest[k * 2], women[k], rest[k * 2 + 1]]): post('/api/act', J, {'do': 'pick', 'id': p['id'], 'slot': slot}, cid)
        made.append(post('/api/act', J, {'do': 'form'}, cid)['formed'])
START = 20829
import datetime; assert (datetime.date(2027, 1, 11) - datetime.date(1970, 1, 1)).days == START
upto = lambda n: [dict(emp=e, name='', days=[[START + i, x] for i, x in enumerate(v[:n])]) for e, v in raw.items()]
adm('steps', {'rows': upto(18)}); part = get('/api/scores'); assert [part['all']['days']] + [x['days'] for x in part['streams']] == [18, 10, 8]
adm('nosteps'); rows = upto(28)
out = adm('steps', {'rows': rows + [dict(emp='NOBODY', name='X', days=[[START, 5]]), dict(emp='S001', name='', days=[[START + 2, 999999], [START - 1, 5]])]})
assert out['unknown'] == ['X'] and len(out['bad']) == 1 and out['stepPeople'] == 100 and out['saved'] == 2800, (out['unknown'], out['bad'], out['saved'])
assert adm('steps', {'rows': rows})['saved'] == 0, 'loading the same sheet twice changes nothing'
info = {e: (band(a), g[0]) for e, n, a, g, t, *_ in people}
st = adm('state'); play = [p for p in st['people'] if p['no']]
tot = {p['id']: sum(steps[p['emp']]) for p in play}
sc = get('/api/scores'); tots = lambda x: {i: t for i, t in zip(sc['ids'], x['t']) if i in tot}
assert sc['all']['days'] == 28 and [x['days'] for x in sc['streams']] == [10, 18] and tots(sc['all']) == tot
assert all(p['total'] == sum(steps[p['emp']]) for p in st['people']), 'the organiser sees capped totals too'
assert any(max(v) > CAP for v in raw.values()) and max(c[2] for c in adm('sheet')['cells']) > CAP, 'the numbers as loaded are kept'
def want(me, test, tot):
    v = [tot[p['id']] for p in play if test(info[p['emp']])]; return [1 + sum(x > tot[me['id']] for x in v), len(v), max(v)]
CUT = [(0, 10), (10, 28), (0, 28)]
for k5, (x, y) in enumerate(CUT):
    part = {p['id']: sum(steps[p['emp']][x:y]) for p in play}
    if k5 < 2: assert tots(sc['streams'][k5]) == part
    for p in play:
        r = adm('score', {'id': p['id'], 'stream': k5})['score']; a, g = info[p['emp']]
        assert r['total'] == part[p['id']] and r['days'] == y - x
        for k, test in dict(all=lambda i: 1, age=lambda i: i[0] == a, sex=lambda i: i[1] == g, both=lambda i: i == (a, g)).items():
            assert sorted(q[0] for q in r[k]['list']) == sorted(q['id'] for q in play if test(info[q['emp']])) and all(part[i] == n and rk == 1 + sum(part[j[0]] > n for j in r[k]['list']) for i, n, rk in r[k]['list']), (p['name'], k, 'names')
            assert [r[k]['rank'], r[k]['of'], r[k]['top']] == want(p, test, part), (p['name'], k5, k)
adm('sample'); assert get('/api/sample') is None, 'nobody is shown until the organiser chooses a sample'
adm('sample', {'id': play[0]['id']}); assert get('/api/sample')['id'] == play[0]['id'] and get('/api/sample?stream=1')['days'] == 18
adm('roster', {'people': [dict(emp=e, name=n, dept=fn, bu=bu, loc=loc, desig=t, email=em, mobile=str(mob)) for e, n, a, g, t, c, bu, fn, loc, em, mob in people]}); assert get('/api/sample') is None, 'a new list hides the card'
ppl = get('/api/people'); pub = json.dumps(ppl) + json.dumps(sc) + json.dumps(get('/api/state'))
assert '@example.com' not in pub and '90000000' not in pub and 'mobile' not in pub and 'email' not in pub, 'mobile numbers and email addresses never reach employees'
assert sorted(p[9] for p in ppl['people']) == sorted(raw) and set(ppl['bus']) == {r[6] for r in people}, 'employee IDs (for the search) and business units are in the list'
print(f'PASS: {len(made)} groups, {len(play)} people, 4 ranks each in all 3 stream choices match the separate calculation')
