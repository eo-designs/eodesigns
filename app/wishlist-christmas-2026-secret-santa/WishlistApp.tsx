'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { amazonPage, fromAmazon } from '@/lib/wishlist-parse';

const API = '/api/wishlist';
const GROUP_KEY = 'xmas-wl:group';
const ME_KEY = 'xmas-wl:me';
const localKey = (g: string) => `xmas-wl:items:${g}`;

// `code` is what people type (sent with every request); `key` only names this device's preview-mode storage.
type Group = { key: string; code: string; label: string; names: string[]; configured: boolean; shared?: Record<string, string[]> };
type Item = {
  id: string;
  person: string;
  url: string | null;
  title: string;
  image: string | null;
  price: string | null;
  store: string | null;
  notes: string | null;
  created_at?: string;
};
type Draft = { url: string; title: string; image: string; price: string; store: string; notes: string };
type Field = 'title' | 'price' | 'store';
const emptyDraft: Draft = { url: '', title: '', image: '', price: '', store: '', notes: '' };
const blank = (s: string) => s.trim() || null;

// Uses the database when connected; otherwise "preview mode" saves on this device only.
function store(g: Group) {
  const readLocal = (): Item[] => {
    try {
      return JSON.parse(localStorage.getItem(localKey(g.key)) || '[]');
    } catch {
      return [];
    }
  };
  const writeLocal = (items: Item[]) => localStorage.setItem(localKey(g.key), JSON.stringify(items));
  const toRow = (d: Draft) => ({
    url: blank(d.url),
    title: d.title.trim(),
    image: blank(d.image),
    price: blank(d.price),
    store: blank(d.store),
    notes: blank(d.notes),
  });
  const call = async (method: string, body?: unknown, qs = '') => {
    const r = await fetch(`${API}${qs}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again.');
    return j;
  };

  return {
    async list(): Promise<Item[]> {
      if (!g.configured) return readLocal();
      return (await call('GET', undefined, `?${new URLSearchParams({ group: g.code })}`)).items;
    },
    async add(person: string, d: Draft): Promise<Item> {
      if (!g.configured) {
        const item: Item = { id: crypto.randomUUID(), person, ...toRow(d), created_at: new Date().toISOString() };
        writeLocal([...readLocal(), item]);
        return item;
      }
      return (await call('POST', { group: g.code, person, ...toRow(d) })).item;
    },
    async update(person: string, id: string, d: Draft): Promise<Item> {
      if (!g.configured) {
        const all = readLocal().map((i) => (i.id === id ? { ...i, ...toRow(d) } : i));
        writeLocal(all);
        return all.find((i) => i.id === id)!;
      }
      return (await call('PATCH', { id, group: g.code, person, ...toRow(d) })).item;
    },
    async remove(person: string, id: string) {
      if (!g.configured) return writeLocal(readLocal().filter((i) => i.id !== id));
      const qs = new URLSearchParams({ id, group: g.code, person });
      await call('DELETE', undefined, `?${qs}`);
    },
  };
}

export default function WishlistApp() {
  const [group, setGroup] = useState<Group | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Come back to the same family + name on this device.
  useEffect(() => {
    const code = localStorage.getItem(GROUP_KEY);
    if (!code) return setReady(true);
    fetch(`${API}/group?code=${encodeURIComponent(code)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((g: Group | null) => {
        if (g) {
          setGroup(g);
          const saved = localStorage.getItem(ME_KEY);
          if (saved && g.names.includes(saved)) setMe(saved);
        }
      })
      .finally(() => setReady(true));
  }, []);

  const leave = () => {
    localStorage.removeItem(GROUP_KEY);
    localStorage.removeItem(ME_KEY);
    setGroup(null);
    setMe(null);
  };

  return (
    <div className="xwl-page relative min-h-screen overflow-hidden px-4 pb-20 pt-10">
      <Snow />
      <div className="relative z-10 mx-auto max-w-3xl">
        {!ready ? (
          <p className="text-center text-[#fdf6e3]">Loading…</p>
        ) : !group ? (
          <CodeScreen
            onFound={(g) => {
              localStorage.setItem(GROUP_KEY, g.code); // remember the code, not the storage key
              setGroup(g);
            }}
          />
        ) : !me ? (
          <WhoScreen
            group={group}
            onPick={(n) => {
              localStorage.setItem(ME_KEY, n);
              setMe(n);
            }}
            onLeave={leave}
          />
        ) : (
          <Lists group={group} me={me} onSwitch={() => { localStorage.removeItem(ME_KEY); setMe(null); }} onLeave={leave} />
        )}
      </div>
      <Styles />
    </div>
  );
}

// ---------------------------------------------------------------- screens
function CodeScreen({ onFound }: { onFound: (g: Group) => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setErr('');
    try {
      const r = await fetch(`${API}/group?code=${encodeURIComponent(code.trim())}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      onFound(j);
    } catch (e: any) {
      setErr(e.message || 'We don’t know that family code.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="text-center">
      <p className="text-5xl">🎄</p>
      <h1 className="xwl-title mt-4 text-4xl sm:text-5xl">Christmas Wish Lists</h1>
      <p className="mt-3 text-[#fdf6e3]/85">Type your family code to see everyone’s lists.</p>
      <form onSubmit={submit} className="xwl-card mx-auto mt-8 max-w-sm p-5 text-left">
        <label className="block text-sm font-semibold text-[#374151]">Family code</label>
        <input value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoCapitalize="none" className="xwl-input mt-1" />
        {err && <p className="mt-2 text-sm font-medium text-[#b91c1c]">{err}</p>}
        <button disabled={busy || !code.trim()} className="xwl-btn mt-4 w-full">{busy ? 'Checking…' : 'Open our lists 🎁'}</button>
      </form>
    </div>
  );
}

function WhoScreen({ group, onPick, onLeave }: { group: Group; onPick: (n: string) => void; onLeave: () => void }) {
  return (
    <div className="text-center">
      <h1 className="xwl-title text-4xl sm:text-5xl">{group.label}</h1>
      <p className="mt-3 text-[#fdf6e3]/85">Who are you?</p>
      <div className="mx-auto mt-6 grid max-w-md grid-cols-2 gap-3 sm:grid-cols-3">
        {group.names.map((n) => (
          <button key={n} onClick={() => onPick(n)} className="xwl-card px-4 py-4 text-lg font-semibold text-[#14532d] transition hover:-translate-y-0.5">
            {n}
          </button>
        ))}
      </div>
      <button onClick={onLeave} className="mt-8 text-sm text-[#fdf6e3]/70 underline">Not your family? Use a different code</button>
    </div>
  );
}

function Lists({ group, me, onSwitch, onLeave }: { group: Group; me: string; onSwitch: () => void; onLeave: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const [view, setView] = useState<string>(me);
  const s = store(group);

  const load = useCallback(async () => {
    try {
      setItems(await s.list());
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.code, group.configured]);

  useEffect(() => {
    load();
    if (!group.configured) return;
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [load, group.configured]);

  const save = async (d: Draft) => {
    if (editing && editing !== 'new') await s.update(me, editing.id, d);
    else await s.add(me, d);
    setEditing(null);
    await load();
  };
  const remove = async (i: Item) => {
    if (!confirm(`Remove “${i.title}” from your list?`)) return;
    try {
      await s.remove(me, i.id);
      await load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const mine = view === me;
  const shown = (items || []).filter((i) => i.person === view);
  const count = (n: string) => (items || []).filter((i) => i.person === n).length;

  return (
    <div>
      <div className="text-center">
        <h1 className="xwl-title text-4xl sm:text-5xl">{group.label} Wish Lists</h1>
        <p className="mt-2 text-[#fdf6e3]/85">
          Hi {me}! 👋{' '}
          <button onClick={onSwitch} className="underline">Not {me}?</button>
        </p>
        {!group.configured && (
          <p className="mx-auto mt-3 max-w-md rounded-lg bg-[#fde68a] px-3 py-2 text-sm text-[#78350f]">
            Preview mode: lists are saved on this device only until the database is connected.
          </p>
        )}
      </div>

      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {group.names.map((n) => (
          <button key={n} onClick={() => setView(n)} className={`xwl-chip ${view === n ? 'xwl-chip-on' : ''}`}>
            {n}
            {n === me && <span className="ml-1">(me)</span>}
            {count(n) > 0 && <span className="ml-1 opacity-70">({count(n)})</span>}
          </button>
        ))}
      </div>

      <section className="xwl-card mt-6 p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="xwl-title text-3xl" style={{ color: '#14532d', textShadow: 'none' }}>{mine ? 'My wish list' : `${view}’s list`}</h2>
          {mine && <button onClick={() => setEditing('new')} className="xwl-btn shrink-0">+ Add</button>}
        </div>
        {group.configured && group.shared?.[view] && (
          <p className="mt-1 text-sm text-[#15803d]">
            🔗 {mine ? 'Your' : `${view}’s`} list is shared with {group.shared[view].join(' and ')}, so it only needs to be added once.
          </p>
        )}
        {err && <p className="mt-3 text-sm font-medium text-[#b91c1c]">{err}</p>}
        {!items ? (
          <p className="mt-4 text-[#6b7280]">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="mt-4 text-[#6b7280]">
            {mine ? 'Nothing yet — paste a link from any store to add your first wish!' : 'No items yet.'}
          </p>
        ) : (
          <ul className="mt-4 space-y-3">
            {shown.map((i) => (
              <ItemRow key={i.id} item={i} mine={mine} onEdit={() => setEditing(i)} onRemove={() => remove(i)} />
            ))}
          </ul>
        )}
      </section>

      <p className="mt-8 text-center">
        <button onClick={onLeave} className="text-sm text-[#fdf6e3]/70 underline">Use a different family code</button>
      </p>

      {editing && <ItemForm groupCode={group.code} initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}

function ItemRow({ item, mine, onEdit, onRemove }: { item: Item; mine: boolean; onEdit: () => void; onRemove: () => void }) {
  const body = (
    <div className="flex gap-3">
      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white ring-1 ring-black/5">
        <Thumb src={item.image} alt={item.title} />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="line-clamp-2 font-semibold leading-snug text-[#1f2937] hover:underline">{item.title}</h3>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          {item.price && <span className="rounded-full bg-[#b91c1c] px-2 py-0.5 font-semibold text-white">{item.price}</span>}
          {item.store && <span className="truncate text-[#6b7280]">{item.store}</span>}
        </div>
        {item.notes && <p className="mt-1 whitespace-pre-line text-sm italic text-[#374151]">📝 {item.notes}</p>}
      </div>
    </div>
  );
  return (
    <li className="rounded-xl bg-[#faf7ee] p-3">
      {item.url ? (
        <a href={item.url} target="_blank" rel="noopener noreferrer">{body}</a>
      ) : (
        body
      )}
      {mine && (
        <div className="mt-2 flex justify-end gap-4 text-sm">
          <button onClick={onEdit} className="font-semibold text-[#15803d]">Edit</button>
          <button onClick={onRemove} className="font-semibold text-[#b91c1c]">Remove</button>
        </div>
      )}
    </li>
  );
}

/** Product photo, or a gift if there isn't one (or the store's photo won't load). */
function Thumb({ src, alt }: { src: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (!src || broken) return <span className="text-3xl">🎁</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      onLoad={(e) => e.currentTarget.naturalWidth <= 1 && setBroken(true)}
      className="h-full w-full object-contain"
    />
  );
}

// ---------------------------------------------------------------- add / edit
// Amazon blocks our server. If the server couldn't read an Amazon page, this browser reads it through
// Jina Reader instead, retrying once past Jina's cache in case it had saved a robot-check page.
async function readAmazonHere(link: string) {
  const page = amazonPage(link);
  if (!page) return null;
  for (const fresh of [false, true]) {
    try {
      const r = await fetch('https://r.jina.ai/' + page, {
        headers: { 'X-Return-Format': 'html', ...(fresh ? { 'X-No-Cache': 'true' } : {}) },
      });
      const found = r.ok ? fromAmazon(await r.text()) : null;
      if (found?.title) return found;
    } catch {
      // fall through: the form still lets them type the details in
    }
  }
  return null;
}

// Paste a link → name, price, photo and store fill in. Only fields we couldn't read are shown; notes always.
function ItemForm({ groupCode, initial, onClose, onSave }: { groupCode: string; initial: Item | null; onClose: () => void; onSave: (d: Draft) => Promise<void> }) {
  const [d, setD] = useState<Draft>(
    initial
      ? {
          url: initial.url || '',
          title: initial.title,
          image: initial.image || '',
          price: initial.price || '',
          store: initial.store || '',
          notes: initial.notes || '',
        }
      : emptyDraft,
  );
  const [fetching, setFetching] = useState(false);
  const [looked, setLooked] = useState(!!initial);
  const [lastLooked, setLastLooked] = useState(initial?.url || '');
  const [manual, setManual] = useState(!!initial && !initial.url);
  const [missing, setMissing] = useState<Set<Field>>(
    () => new Set(initial ? (['title', 'price', 'store'] as const).filter((k) => !initial[k]) : []),
  );
  const [hint, setHint] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setD((p) => ({ ...p, [k]: e.target.value }));

  const lookup = async (raw: string, force = false): Promise<Draft | null> => {
    const url = raw.trim().match(/https?:\/\/\S+/)?.[0]; // works even if they paste "Check this out! https://..."
    if (!url) {
      setErr('Enter a valid product link.');
      return null;
    }
    if (!force && url === lastLooked) return d;
    setFetching(true);
    setHint('');
    setErr('');
    try {
      const r = await fetch(`${API}/preview?${new URLSearchParams({ url, group: groupCode })}`);
      const j = await r.json();
      if (!r.ok && r.status !== 502) {
        setErr(j.error || 'Could not check this link.');
        return null;
      }
      if (!r.ok) {
        setMissing(new Set(['title', 'price', 'store']));
        const next = { ...d, url };
        setD(next);
        setLastLooked(url);
        setHint('We couldn’t check this link. Enter the product details manually.');
        return next;
      }
      if (!j.title || !j.image || j.note) {
        const amz = await readAmazonHere(j.url || url);
        if (amz) Object.assign(j, { title: amz.title, image: amz.image || j.image, price: amz.price || j.price, note: undefined });
      }
      const next: Draft = {
        ...d,
        url: j.url || url,
        title: j.title || d.title,
        image: j.image || d.image,
        price: j.price || d.price,
        store: j.store || d.store,
      };
      setD(next);
      setLastLooked(next.url);
      // Store blocked us: the name is only a guess from the link, so show every field to check.
      const miss = new Set<Field>(j.note ? ['title', 'price', 'store'] : (['title', 'price', 'store'] as const).filter((k) => !next[k].trim()));
      setMissing(miss);
      setHint(
        j.note ||
          (miss.size === 0 ? '✨ Found it!' : miss.has('title') ? 'That store didn’t share details. Type the name below.' : 'Got most of it — fill in what’s missing.'),
      );
      return next;
    } catch {
      setErr('Could not check this link. Please try again.');
      return null;
    } finally {
      setLooked(true);
      setFetching(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    let draft = d;
    if (d.url.trim() && d.url.trim() !== lastLooked) {
      const checked = await lookup(d.url);
      if (!checked) return;
      draft = checked;
    }
    if (!draft.title.trim()) {
      setLooked(true);
      setMissing((m) => new Set(m).add('title'));
      return setErr('Give it a name.');
    }
    setSaving(true);
    setErr('');
    try {
      await onSave(draft);
    } catch (e: any) {
      setErr(e.message);
      setSaving(false);
    }
  };

  const show = (k: Field) => manual || missing.has(k);

  // Rendered into <body> so it sits above the sticky navbar (the page's <main> is its own z-10 layer).
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="xwl-card max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-b-none p-5 sm:rounded-b-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="xwl-title text-2xl" style={{ color: '#14532d', textShadow: 'none' }}>{initial ? 'Edit item' : 'Add to my list'}</h3>
          <button type="button" onClick={onClose} className="text-2xl leading-none text-[#6b7280]">×</button>
        </div>

        {!manual && (
          <>
            <label className="mt-4 block text-sm font-semibold text-[#374151]">Paste a link from any store</label>
            <input
              value={d.url}
              onChange={set('url')}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text');
                if (/https?:\/\//.test(text)) setTimeout(() => lookup(text), 0);
              }}
              onBlur={() => d.url.trim() && lookup(d.url)}
              placeholder="https://…"
              inputMode="url"
              autoFocus={!initial}
              className="xwl-input mt-1"
            />
            <p className="mt-1 text-xs text-[#6b7280]">We’ll grab the name, price, photo and store for you.</p>
            {looked && d.url.trim() && (
              <button
                type="button"
                disabled={fetching}
                onClick={() => lookup(d.url, true)}
                className="mt-2 text-sm text-[#15803d] underline"
              >
                Refresh product details
              </button>
            )}
          </>
        )}
        {fetching && <p className="mt-2 text-sm text-[#15803d]">Asking the elves… 🧝</p>}
        {hint && !fetching && <p className="mt-2 text-sm text-[#15803d]">{hint}</p>}

        {(d.image || d.title) && (
          <div className="mt-4 flex gap-3 rounded-xl bg-[#f3efe2] p-3">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
              <Thumb src={d.image} alt="" />
            </div>
            <div className="min-w-0 text-sm">
              <p className="line-clamp-2 font-semibold">{d.title || 'Untitled'}</p>
              <p className="text-[#6b7280]">{[d.price, d.store].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
        )}

        {looked && show('title') && (
          <>
            <label className="mt-4 block text-sm font-semibold text-[#374151]">Item name *</label>
            <input value={d.title} onChange={set('title')} placeholder="e.g. Cozy flannel pajamas" className="xwl-input mt-1" />
          </>
        )}
        {looked && (show('price') || show('store')) && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            {show('price') && (
              <div>
                <label className="block text-sm font-semibold text-[#374151]">Price</label>
                <input value={d.price} onChange={set('price')} placeholder="$25" className="xwl-input mt-1" />
              </div>
            )}
            {show('store') && (
              <div>
                <label className="block text-sm font-semibold text-[#374151]">Store</label>
                <input value={d.store} onChange={set('store')} placeholder="Target" className="xwl-input mt-1" />
              </div>
            )}
          </div>
        )}
        {manual && (
          <>
            <label className="mt-3 block text-sm font-semibold text-[#374151]">Link (optional)</label>
            <input value={d.url} onChange={set('url')} placeholder="https://…" inputMode="url" className="xwl-input mt-1" />
          </>
        )}

        <label className="mt-3 block text-sm font-semibold text-[#374151]">Notes (optional)</label>
        <textarea
          value={d.notes}
          onChange={set('notes')}
          rows={3}
          placeholder="Size M, shoe size 10, color red, any flavor…"
          className="xwl-input mt-1"
        />

        {err && <p className="mt-3 text-sm font-medium text-[#b91c1c]">{err}</p>}
        <button disabled={saving || fetching} className="xwl-btn mt-5 w-full">
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Add to my list 🎄'}
        </button>
        <button
          type="button"
          onClick={() => {
            setManual((m) => !m);
            setLooked(true);
          }}
          className="mt-3 w-full text-sm text-[#15803d] underline"
        >
          {manual ? 'Use a link instead' : 'No link? Type it in'}
        </button>
      </form>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- decorations
type Flake = { left: number; size: number; dur: number; delay: number; drift: number; key: number };

function Snow() {
  // Random positions are created in the browser only (avoids server/browser mismatch).
  const [flakes, setFlakes] = useState<Flake[]>([]);
  useEffect(() => {
    setFlakes(
      Array.from({ length: 45 }, (_, i) => ({
        left: Math.random() * 100,
        size: 4 + Math.random() * 8,
        dur: 8 + Math.random() * 12,
        delay: -Math.random() * 20,
        drift: (Math.random() - 0.5) * 80,
        key: i,
      })),
    );
  }, []);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0">
      {flakes.map((f) => (
        <span
          key={f.key}
          className="xwl-flake"
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            animationDuration: `${f.dur}s`,
            animationDelay: `${f.delay}s`,
            ['--drift' as string]: `${f.drift}px`,
          }}
        />
      ))}
    </div>
  );
}

function Styles() {
  return (
    <style
      dangerouslySetInnerHTML={{
        __html: `
      .xwl-page { background: radial-gradient(ellipse at top, #166534 0%, #14532d 45%, #052e16 100%); }
      .xwl-title { font-family: 'Georgia', 'Times New Roman', serif; font-weight: 700; color: #fdf6e3;
        text-shadow: 0 2px 12px rgba(0,0,0,.35); }
      .xwl-card { background: #fffdf7; border-radius: 1rem; box-shadow: 0 10px 30px rgba(0,0,0,.25);
        border-top: 6px solid #b91c1c; color: #1f2937; }
      .xwl-input { width: 100%; border: 1px solid #d6d3c4; border-radius: .6rem; padding: .6rem .75rem;
        background: #fff; color: #1f2937; outline: none; }
      .xwl-input:focus { border-color: #15803d; box-shadow: 0 0 0 3px rgba(21,128,61,.2); }
      .xwl-btn { background: #b91c1c; color: #fff; font-weight: 700; border-radius: .7rem; padding: .6rem 1rem; }
      .xwl-btn:hover { background: #991b1b; }
      .xwl-btn:disabled { opacity: .6; cursor: not-allowed; }
      .xwl-chip { border-radius: 999px; padding: .4rem .9rem; font-weight: 600; font-size: .9rem;
        background: rgba(253,246,227,.12); color: #fdf6e3; border: 1px solid rgba(253,246,227,.3); }
      .xwl-chip-on { background: #fdf6e3; color: #14532d; }
      .xwl-flake { position: absolute; top: -12px; border-radius: 999px; background: #fff; opacity: .8;
        animation-name: xwl-fall; animation-timing-function: linear; animation-iteration-count: infinite; }
      @keyframes xwl-fall { to { transform: translate(var(--drift), 105vh); } }
    `,
      }}
    />
  );
}
