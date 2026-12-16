import type { APIRequestContext, Browser } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { command, emailLink, password, returnDate, signupCode } from '../e2e/support';

export type Person = {
  name: string;
  email: string;
  role: 'admin' | 'manager' | 'foreman';
  password: string;
  /** Membership in the demo company, once they have joined. */
  id?: string;
  request?: APIRequestContext;
};
let run = 0;
const person = (name: string, role: Person['role']): Person => ({
  name,
  role,
  email: `${name.toLowerCase().replace(' ', '.')}${name === 'Alex Rivera' ? '' : '+' + process.pid + '-' + run}@example.com`,
  password,
});

export const company = 'Kestrel Ridge Electric';
export const catalog = [
  { photo: 'hammer-drill', category: 'Drills', name: 'Hammer drill', manufacturer: 'Makita', model: 'XPH14', units: 3 },
  {
    photo: 'impact-driver',
    category: 'Drills',
    name: 'Impact driver',
    manufacturer: 'Milwaukee',
    model: '2953',
    units: 3,
  },
  {
    photo: 'reciprocating-saw',
    category: 'Saws',
    name: 'Reciprocating saw',
    manufacturer: 'DeWalt',
    model: 'DCS367',
    units: 2,
  },
  {
    photo: 'band-saw',
    category: 'Saws',
    name: 'Portable band saw',
    manufacturer: 'Milwaukee',
    model: '2729',
    units: 2,
  },
  {
    photo: 'laser-level',
    category: 'Layout',
    name: 'Rotary laser level',
    manufacturer: 'DeWalt',
    model: 'DW074',
    units: 2,
  },
  {
    photo: 'conduit-bender',
    category: 'Conduit',
    name: 'Conduit bender',
    manufacturer: 'Klein',
    model: '56206',
    units: 3,
  },
  {
    photo: 'knockout-punch',
    category: 'Conduit',
    name: 'Knockout punch set',
    manufacturer: 'Greenlee',
    model: '7238SB',
    units: 1,
  },
  {
    photo: 'pipe-threader',
    category: 'Conduit',
    name: 'Pipe threader',
    manufacturer: 'Ridgid',
    model: '700',
    units: 1,
  },
  {
    photo: 'cable-puller',
    category: 'Wire pulling',
    name: 'Cable puller',
    manufacturer: 'Greenlee',
    model: '6001',
    units: 1,
  },
  { photo: 'fish-tape', category: 'Wire pulling', name: 'Fish tape', manufacturer: 'Klein', model: '56331', units: 3 },
  {
    photo: 'circuit-tracer',
    category: 'Testers',
    name: 'Circuit tracer',
    manufacturer: 'Ideal',
    model: '61-534',
    units: 1,
  },
  { photo: 'multimeter', category: 'Testers', name: 'Multimeter', manufacturer: 'Fluke', model: '87V', units: 3 },
  { photo: 'clamp-meter', category: 'Testers', name: 'Clamp meter', manufacturer: 'Fluke', model: '376', units: 2 },
  {
    photo: 'extension-ladder',
    category: 'Access',
    name: 'Extension ladder',
    manufacturer: 'Werner',
    model: 'D6228',
    units: 2,
  },
];
/** Units of these tools are registered at the second warehouse instead of the main one. */
const northYard = ['Extension ladder', 'Pipe threader', 'Cable puller'];

type Asset = { id: string; revision: number };
const address = () => ({ 'X-Real-IP': `tutorial-${crypto.randomUUID()}` });
const api = async (browser: Browser) =>
  (await browser.newContext({ baseURL: 'http://127.0.0.1:4173', extraHTTPHeaders: address() })).request;

/** Sign a browser or API session in as one of the demo people, replacing whoever was signed in. */
export async function signIn(request: APIRequestContext, who: Person) {
  await command(request, '/api/auth/sign-in', { email: who.email, password: who.password });
}

async function newOwner(browser: Browser, who: Person) {
  const request = await api(browser);
  await command(request, '/api/auth/signup', {
    email: who.email,
    name: who.name,
    signup_code: signupCode(),
    company_name: company,
  });
  const verify = new URL(await emailLink(who.email, '/verify-email'), 'http://localhost');
  await command(request, '/api/auth/verify-signup', { token: verify.searchParams.get('token'), password });
  const made = await command(request, '/api/companies', {
    request_key: crypto.randomUUID(),
    name: company,
    preferred_name: who.name,
    signup_code: '',
    starter_catalog: who.email === 'admin@example.com',
  });
  who.request = request;
  return { request, base: `/api/companies/${made.id}` };
}

let empty: Promise<{ owner: Person; base: string }> | undefined;
/** A brand-new company with nothing in it, for the tutorial that sets one up by hand. */
export const fresh = (browser: Browser) =>
  (empty ??= (async () => {
    const owner = person('Sam Carter', 'admin');
    owner.email = 'admin@example.com';
    const { base } = await newOwner(browser, owner);
    return { owner, base };
  })());

/** Each tutorial starts in its own independent copy of the same company. */
export async function world(browser: Browser, inviteAlex = false) {
  run++;
  const sam = person('Sam Carter', 'admin');
  const people = {
    sam,
    dana: person('Dana Brooks', 'manager'),
    luis: person('Luis Ortega', 'manager'),
    maria: person('Maria Lopez', 'foreman'),
    jordan: person('Jordan Kim', 'foreman'),
    priya: person('Priya Patel', 'foreman'),
    tom: person('Tom Becker', 'foreman'),
    chris: person('Chris Evans', 'foreman'),
    /** Invited but not yet joined: the foreman's guide starts from his invitation email. */
    alex: person('Alex Rivera', 'foreman'),
  };
  const { request: owner, base } = await newOwner(browser, sam);
  const me = await (await owner.get('/api/me')).json();
  sam.id = me.memberships[0].membership_id;

  const main = await command(owner, `${base}/warehouses`, { name: 'Main warehouse' });
  const north = await command(owner, `${base}/warehouses`, { name: 'North yard' });
  const assets: Record<string, Asset[]> = {};
  const categories: Record<string, { id: string }> = {};
  for (const tool of catalog) {
    categories[tool.category] ??= await command(owner, `${base}/tool-categories`, { name: tool.category });
    const model = await command(owner, `${base}/tool-models`, {
      category_id: categories[tool.category].id,
      name: tool.name,
      manufacturer: tool.manufacturer,
      model_number: tool.model,
    });
    assets[tool.name] = [];
    for (let unit = 1; unit <= tool.units; unit += 1) {
      const photo = await upload(owner, base, tool.photo);
      assets[tool.name].push(
        await command(owner, `${base}/tools`, {
          request_key: crypto.randomUUID(),
          tool_model_id: model.id,
          warehouse_id: (northYard.includes(tool.name) ? north : main).id,
          serial_number: `${tool.model}-${String(unit).padStart(3, '0')}`,
          photo_id: photo.id,
        }),
      );
    }
  }

  for (const who of Object.values(people).filter((item) => item !== sam)) {
    if (who === people.alex && !inviteAlex) continue;
    const invitation = await command(owner, `${base}/invitations`, {
      email: who.email,
      preferred_name: who.name,
      role: who.role,
    });

    if (who === people.alex) continue;
    who.request = await api(browser);
    const session = await command(who.request, '/api/auth/invitation-signup', {
      name: who.name,
      token: invitation.token,
      password,
    });
    who.id = session.memberships[0].membership_id;
  }

  const jobs: Record<string, { id: string }> = {};
  const crews: Record<string, Person[]> = {
    'Library wiring': [people.maria, people.jordan],
    'Riverside school remodel': [people.priya, people.tom, people.maria],
    'Harbor Street apartments': [people.chris, people.jordan],
    'Mercy clinic service upgrade': [people.tom],
  };
  for (const [name, crew] of Object.entries(crews)) {
    jobs[name] = await command(owner, `${base}/jobs`, { name });
    // Each assignment moves the job on one revision.
    for (const [index, who] of crew.entries())
      await command(owner, `${base}/jobs/${jobs[name].id}/assignments`, {
        expected_revision: index + 1,
        membership_id: who.id,
        reason: 'Assigned to the crew',
      });
  }

  const tool = async (asset: Asset) => (await owner.get(`${base}/tools/${asset.id}`)).json() as Promise<Asset>;
  /** Send a tool to a person and leave it waiting for them to accept. */
  const offer = async (from: Person, asset: Asset, to: Person, note = '') =>
    command(from.request!, `${base}/tools/${asset.id}/handoffs`, {
      expected_revision: (await tool(asset)).revision,
      request_key: crypto.randomUUID(),
      destination_membership_id: to.id,
      note,
    });
  /** Hand a tool from wherever it is to a person, who accepts it. */
  async function give(from: Person, asset: Asset, to: Person, note = '') {
    const handoff = await offer(from, asset, to, note);
    await command(to.request!, `${base}/handoffs/${handoff.id}/accept`, {
      expected_revision: handoff.revision,
      expected_return_on: returnDate(7),
    });
  }
  /** Put someone on a job's crew. */
  async function assign(job: string, who: Person) {
    const all = (await (await owner.get(`${base}/jobs`)).json()).items as { id: string; revision: number }[];
    await command(owner, `${base}/jobs/${jobs[job].id}/assignments`, {
      expected_revision: all.find((item) => item.id === jobs[job].id)!.revision,
      membership_id: who.id,
      reason: 'Assigned to the crew',
    });
  }
  const out: [string, number, Person][] = [
    ['Hammer drill', 0, people.maria],
    ['Fish tape', 0, people.maria],
    ['Multimeter', 0, people.maria],
    ['Impact driver', 0, people.jordan],
    ['Conduit bender', 0, people.jordan],
    ['Reciprocating saw', 0, people.tom],
    ['Clamp meter', 0, people.tom],
    ['Conduit bender', 1, people.priya],
    ['Fish tape', 1, people.priya],
    ['Extension ladder', 0, people.chris],
    ['Impact driver', 1, people.chris],
  ];
  for (const [name, unit, to] of out) await give(sam, assets[name][unit], to);

  // Work waiting on the office: two requests, a return, and a damaged saw.
  await command(people.priya.request!, `${base}/tools/${assets['Multimeter'][1].id}/requests`, {
    request_key: crypto.randomUUID(),
    note: 'Panel checks at Riverside on Thursday',
  });
  await command(people.tom.request!, `${base}/tools/${assets['Portable band saw'][0].id}/requests`, {
    request_key: crypto.randomUUID(),
    note: 'Cutting strut at the clinic',
  });
  await command(people.chris.request!, `${base}/tools/${assets['Extension ladder'][0].id}/handoffs`, {
    expected_revision: (await tool(assets['Extension ladder'][0])).revision,
    request_key: crypto.randomUUID(),
    destination_warehouse_id: north.id,
    note: 'Done with the ladder at Harbor Street',
  });
  await command(people.tom.request!, `${base}/tools/${assets['Reciprocating saw'][0].id}/incidents`, {
    expected_revision: (await tool(assets['Reciprocating saw'][0])).revision,
    kind: 'damage',
    description: 'Blade clamp will not lock. Blade slips out under load.',
  });

  return {
    base,
    people,
    warehouses: { main, north },
    assets,
    jobs,
    tool,
    give,
    offer,
    assign,
    invitationLink: (who: Person) => emailLink(who.email, '/invite/'),
    /** Give an API session to someone who joined through the app during a recording. */
    async joined(who: Person) {
      who.request ??= await api(browser);
      await signIn(who.request, who);
      const mine = await (await who.request.get('/api/me')).json();
      who.id = mine.memberships[0].membership_id;
      return who;
    },
  };
}

/** Upload one of the stock tool photos, ready to attach to a new tool. */
export async function upload(request: APIRequestContext, base: string, name: string) {
  const csrf = await (await request.get('/api/auth/csrf')).json();
  const response = await request.post(`${base}/files`, {
    headers: { 'X-CSRFToken': csrf.csrf_token },
    multipart: {
      purpose: 'registration',
      file: { name: `${name}.jpg`, mimeType: 'image/jpeg', buffer: await readFile(`tutorials/photos/${name}.jpg`) },
    },
  });
  if (!response.ok()) throw new Error(`Photo upload failed: ${await response.text()}`);
  return response.json();
}
