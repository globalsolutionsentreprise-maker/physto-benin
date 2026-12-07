// Mock de @supabase/supabase-js pour client-acces — 100% hors ligne, aucune prod.
// Scénario piloté par __config() ; les effets sont journalisés dans __log().

let scenario = {};
const freshLog = () => ({
  inserts: [], updates: [], createUserCalls: 0, createUserEmails: [],
  listUsersCalls: 0, generateLinkCalls: 0, bans: [], calls: [],
});
let log = freshLog();

export function __config(c) { scenario = c || {}; log = freshLog(); }
export function __log() { return log; }

export function createClient(_url, _key) {
  return {
    auth: {
      admin: {
        async createUser({ email, password }) {
          log.createUserCalls++; log.createUserEmails.push(email); log.calls.push("createUser");
          if (scenario.createUserError) return { data: null, error: { message: scenario.createUserError } };
          return { data: { user: { id: scenario.newAuthId || "u-new", email } }, error: null };
        },
        async listUsers(opts) {
          log.listUsersCalls++;
          if (scenario.listError) return { data: null, error: { message: scenario.listError } };
          const page = opts?.page || 1;
          return { data: { users: page === 1 ? (scenario.authUsers || []) : [] }, error: null };
        },
        async updateUserById(id, attrs) {
          log.bans.push({ id, ban_duration: attrs?.ban_duration }); log.calls.push("updateUserById");
          if (scenario.updateUserByIdError) return { data: null, error: { message: scenario.updateUserByIdError } };
          return { data: null, error: null };
        },
        async generateLink({ type, email, options }) {
          log.generateLinkCalls++; log.calls.push("generateLink");
          if (scenario.generateLinkError) return { data: null, error: { message: scenario.generateLinkError } };
          const props = scenario.noHashedToken
            ? { action_link: `https://mock.supabase.co/auth/v1/verify?type=${type}&redirect_to=${encodeURIComponent(options?.redirectTo || "")}` }
            : { hashed_token: "HASH123" };
          return { data: { properties: props }, error: null };
        },
      },
    },
    from(table) {
      let op = "select"; let pending = null; const filters = {};
      const b = {
        select() { return b; },
        order() { return b; },
        insert(obj) { op = "insert"; pending = obj; return b; },
        update(fields) { op = "update"; pending = fields; return b; },
        eq(col, val) { if (col !== undefined) filters[col] = val; return b; },
        neq() { return b; },
        async maybeSingle() {
          // Requête par user_id = contrôle « compte déjà rattaché à un autre client ».
          if (filters.user_id !== undefined) return { data: scenario.autreClient ?? null, error: null };
          return { data: scenario.client ?? null, error: scenario.selectError || null };
        },
        // Awaité directement : builder thenable (liste, insert journal, update).
        then(resolve, reject) {
          let res;
          if (op === "insert") { log.inserts.push({ table, obj: pending }); log.calls.push("insert"); res = { data: null, error: scenario.insertError || null }; }
          else if (op === "update") { log.updates.push({ table, obj: pending }); log.calls.push("update"); res = { data: null, error: scenario.updateError || null }; }
          else { res = { data: scenario.clientsList || [], error: scenario.listSelectError || null }; }
          return Promise.resolve(res).then(resolve, reject);
        },
      };
      return b;
    },
  };
}
