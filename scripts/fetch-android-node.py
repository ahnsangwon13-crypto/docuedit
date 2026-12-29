"""Resolves Node for Android from Termux packages, checks hashes and 16 KB alignment, and lists its libraries."""
import hashlib, io, lzma, os, re, ssl, struct, sys, tarfile, urllib.request
ctx = ssl._create_unverified_context()
base = 'https://packages.termux.dev/apt/termux-main/'
out = os.path.join(os.environ['LOCALAPPDATA'], 'docuedit-android', 'termux'); os.makedirs(out, exist_ok=True)
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'curl'}), context=ctx).read()

def align(b):
    is64 = b[4] == 2
    off = struct.unpack_from('<Q' if is64 else '<I', b, 32 if is64 else 28)[0]
    size, n = struct.unpack_from('<HH', b, 54 if is64 else 42)
    a = []
    for i in range(n):
        p = off + i * size
        if struct.unpack_from('<I', b, p)[0] == 1: a.append(struct.unpack_from('<Q' if is64 else '<I', b, p + (48 if is64 else 28))[0])
    return min(a)

for arch in ('aarch64', 'x86_64', 'arm'):
    idx = get(f'{base}dists/stable/main/binary-{arch}/Packages').decode()
    pk = {}
    for block in idx.split('\n\n'):
        d = dict(re.findall(r'^([\w-]+): (.*)$', block, re.M))
        if d: pk[d['Package']] = d
    print(arch, {k: pk[k]['Version'] for k in ('nodejs', 'nodejs-lts') if k in pk})
    todo, seen = (['zlib'] if arch == 'arm' else ['nodejs-lts']), []
    while todo:
        p = todo.pop()
        if p in seen or p not in pk: continue
        seen.append(p)
        todo += [re.sub(r'\s*\(.*', '', x).split('|')[0].strip() for x in pk[p].get('Depends', '').split(',') if x.strip()]
    print(' packages', [(p, pk[p]['Version']) for p in seen])
    for p in seen:
        deb = get(base + pk[p]['Filename'])
        assert hashlib.sha256(deb).hexdigest() == pk[p]['SHA256'], p
        i = 8
        while i < len(deb):
            name, size = deb[i:i + 16].decode().strip().rstrip('/'), int(deb[i + 48:i + 58]); body = deb[i + 60:i + 60 + size]; i += 60 + size + size % 2
            if not name.startswith('data.tar'): continue
            t = tarfile.open(fileobj=io.BytesIO(body), mode='r:*')
            for m in t:
                n = m.name.split('/usr/')[-1]
                if (re.match(r'lib/[^/]+\.so[^/]*$', n) or n == 'bin/node'):
                    if m.issym(): print('   link', n, '->', m.linkname); continue
                    if not m.isfile(): continue
                    b = t.extractfile(m).read()
                    if b[:4] != b'\x7fELF': continue
                    dest = os.path.join(out, arch, os.path.basename(n)); os.makedirs(os.path.dirname(dest), exist_ok=True); open(dest, 'wb').write(b)
                    print('  ', p, n, f'{len(b) / 1e6:.1f}MB align {align(b)}')
                elif re.search(r'share/doc/[^/]+/(copyright|LICENSE)', n) and m.isfile():
                    dest = os.path.join(out, 'licenses', p + '.txt'); os.makedirs(os.path.dirname(dest), exist_ok=True); open(dest, 'wb').write(t.extractfile(m).read())
