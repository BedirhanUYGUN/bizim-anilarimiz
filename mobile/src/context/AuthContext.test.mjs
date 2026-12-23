import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { QueryClient } from "@tanstack/query-core";
import ts from "typescript";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((finish, fail) => { resolve = finish; reject = fail; });
  return { promise, resolve, reject };
};
const session = (user, version = "1") => ({
  user: { id: user, email: `${user}@example.test` },
  access_token: `${user}-access-${version}`, refresh_token: `${user}-refresh-${version}`,
  expires_at: Date.now() + 3_600_000,
});

test("verification-required signup never adopts a normal authenticated session", async () => {
  const s = await setup({ autoSignIn: false, api: {
    register: async () => ({ ...session("new-user"), verification_required: true, email_verified: false }),
  } });
  try {
    assert.deepEqual(await s.auth().signUp("new@example.test", "password"), { status: "confirm_email" });
    assert.equal(s.auth().isAuthenticated, false);
    assert.equal(s.auth().session, null);
    assert.equal(s.token(), null);
    assert.equal(s.stored(), null);
  } finally { s.cleanup(); }
});

test("a trusted cold invitation survives login as an intent without navigating or redeeming", async () => {
  let redeems = 0;
  const s = await setup({ autoSignIn: false, initialURL: "bizimanilarimiz-test://pairing#code=ABCDE12345", api: {
    redeemInvite: async () => { redeems++; },
  } });
  try {
    s.auth();
    assert.equal(s.invitation().invitation?.code, "ABCDE12345");
    assert.equal(s.routes.length, 0);
    await s.auth().signIn("recipient", "password");
    s.auth(); s.auth();
    assert.equal(s.auth().pendingInvite?.code, "ABCDE12345");
    assert.equal(s.auth().invitationReady, true);
    assert.deepEqual(s.routes, [], "the mounted route guards own navigation");
    assert.equal(redeems, 0);
  } finally { s.cleanup(); }
});

test("a cold password recovery takes precedence over a saved invitation and hydration", async () => {
  const initialURL = deferred();
  const s = await setup({ autoSignIn: false, initialSession: session("user-a"), initialURL: initialURL.promise,
    pendingInvitation: { code: "ABCDE12345", receivedAt: Date.now(), expiresAt: Date.now() + 60_000 },
  });
  try {
    s.auth();
    assert.deepEqual(s.routes, [], "invitation routing must wait for the cold URL");
    initialURL.resolve("bizimanilarimiz://reset-password?token=reset_token");
    await tick(); s.auth();
    assert.equal(s.auth().status, "recovering");
    assert.equal(s.auth().recoveryToken, "reset_token");
    assert.deepEqual(s.routes, []);
    assert.equal(s.invitation().invitation?.code, "ABCDE12345");
  } finally { initialURL.resolve(null); s.cleanup(); }
});

test("untrusted hot links cannot replace auth or stage an invitation", async () => {
  const s = await setup();
  try {
    await s.openLink("https://evil.test/reset-password?token=attack");
    await s.openLink("https://evil.test/invite.html#code=ABCDE12345");
    assert.equal(s.auth().status, "authenticated");
    assert.equal(s.auth().recoveryToken, null);
    assert.equal(s.invitation().invitation, null);
    assert.deepEqual(s.routes, []);
  } finally { s.cleanup(); }
});

test("a late stored session cannot displace an already opened cold recovery", async () => {
  const stored = deferred();
  const s = await setup({ autoSignIn: false, loadSession: () => stored.promise,
    initialURL: "bizimanilarimiz://reset-password?token=reset_token" });
  try {
    assert.equal(s.auth().status, "recovering");
    stored.resolve(session("user-a"));
    await tick();
    assert.equal(s.auth().status, "recovering");
    assert.equal(s.auth().recoveryToken, "reset_token");
  } finally { stored.resolve(null); s.cleanup(); }
});
test("a late cold URL cannot replace a newer foreground password recovery", async () => {
  const initialURL = deferred();
  const s = await setup({ autoSignIn: false, initialURL: initialURL.promise });
  try {
    await s.openLink("bizimanilarimiz://reset-password?token=new_recovery");
    initialURL.resolve("bizimanilarimiz://reset-password?token=old_recovery");
    await tick();
    assert.equal(s.auth().recoveryToken, "new_recovery");
    assert.equal(s.auth().status, "recovering");
  } finally { initialURL.resolve(null); s.cleanup(); }
});
test("a late password reset response cannot clear a newer foreground recovery", async () => {
  const response = deferred();
  const s = await setup({ autoSignIn: false, initialURL: "bizimanilarimiz://reset-password?token=old_reset",
    api: { resetPassword: () => response.promise } });
  try {
    const reset = s.auth().completePasswordReset("old_reset", "password");
    await s.openLink("bizimanilarimiz://reset-password?token=new_reset");
    response.resolve();
    await reset.catch(() => {});
    assert.equal(s.auth().status, "recovering");
    assert.equal(s.auth().recoveryToken, "new_reset");
  } finally { response.resolve(); s.cleanup(); }
});
test("a late password reset response cannot sign out a newer login", async () => {
  const response = deferred();
  const s = await setup({ autoSignIn: false, initialURL: "bizimanilarimiz://reset-password?token=old_reset",
    api: { resetPassword: () => response.promise } });
  try {
    const reset = s.auth().completePasswordReset("old_reset", "password");
    await s.auth().signIn("user-b", "password");
    response.resolve();
    await reset.catch(() => {});
    assert.equal(s.auth().session?.user.id, "user-b");
  } finally { response.resolve(); s.cleanup(); }
});
test("a pending logout cannot replace a newer foreground recovery status", async () => {
  const response = deferred();
  const s = await setup({ api: { logout: () => response.promise } });
  try {
    const logout = s.auth().signOut();
    await s.openLink("bizimanilarimiz://reset-password?token=new_recovery");
    response.resolve(); await logout;
    assert.equal(s.auth().status, "recovering");
    assert.equal(s.auth().recoveryToken, "new_recovery");
  } finally { response.resolve(); s.cleanup(); }
});
test("a delayed verification signup cannot clear a newer foreground recovery", async () => {
  const response = deferred();
  const s = await setup({ autoSignIn: false, api: { register: () => response.promise } });
  try {
    const signup = s.auth().signUp("new@example.test", "password");
    await s.openLink("bizimanilarimiz://reset-password?token=new_recovery");
    response.resolve({ ...session("new"), verification_required: true, email_verified: false });
    await signup.catch(() => {});
    assert.equal(s.auth().status, "recovering");
    assert.equal(s.auth().recoveryToken, "new_recovery");
  } finally { response.resolve(); s.cleanup(); }
});
test("a delayed password change cannot attempt a silent login after a newer recovery begins", async () => {
  const response = deferred();
  let logins = 0;
  const s = await setup({ autoSignIn: false, initialSession: session("user-a"), api: {
    changePassword: () => response.promise, login: async () => { logins++; throw new Error("login failed"); },
  } });
  try {
    const change = s.auth().changePassword("old-password", "new-password");
    await s.openLink("bizimanilarimiz://reset-password?token=new_recovery");
    response.resolve(); await change.catch(() => {});
    assert.equal(logins, 0);
    assert.equal(s.auth().status, "recovering");
    assert.equal(s.auth().recoveryToken, "new_recovery");
  } finally { response.resolve(); s.cleanup(); }
});

test("a wrong current password reports the server's text and keeps the session without a refresh", async () => {
  const calls = [];
  const s = await setup({ fetch: async (url) => {
    calls.push(new URL(url).pathname);
    if (url.endsWith("/auth/login")) return Response.json(session("user-a"));
    if (url.endsWith("/auth/change-password")) return Response.json({ detail: "Mevcut şifre hatalı." }, { status: 400 });
    return Response.json({}, { status: 401 });
  } });
  try {
    const writes = [...s.writes];
    calls.length = 0;
    await assert.rejects(s.auth().changePassword("wrong-password", "new-password"), { message: "Mevcut şifre hatalı." });
    await tick();
    assert.deepEqual(calls, ["/auth/change-password"], "no refresh, silent login or logout may follow");
    assert.equal(s.auth().status, "authenticated");
    assert.equal(s.auth().session?.user.id, "user-a");
    assert.equal(s.token(), "user-a-access-1");
    assert.equal(s.stored()?.refresh_token, "user-a-refresh-1");
    assert.deepEqual(s.writes, writes);
  } finally { s.cleanup(); }
});

for (const relogin of ["succeeds", "fails"]) {
  test(`requests dropped by a password change wait for the new session when relogin ${relogin}`, async () => {
    const login = deferred();
    let logins = 0, refreshes = 0, logouts = 0;
    const reads = [];
    const s = await setup({ fetch: async (url, init) => {
      if (url.endsWith("/auth/login")) return ++logins === 1 ? Response.json(session("user-a")) : login.promise;
      if (url.endsWith("/auth/change-password")) return Response.json({ message: "ok" });
      if (url.endsWith("/auth/refresh")) { refreshes++; return Response.json({}, { status: 401 }); }
      if (url.endsWith("/auth/logout")) { logouts++; return Response.json({}); }
      reads.push(init.headers.Authorization);
      return Response.json([], { status: init.headers.Authorization === "Bearer user-a-access-2" ? 200 : 401 });
    } });
    try {
      const change = s.auth().changePassword("old-password", "new-password");
      await tick();
      const read = s.api.listMemories();
      const outcome = read.then(() => "ok", (error) => error.status);
      await tick();
      assert.equal(refreshes, 0, "the revoked refresh token must not be sent");
      login.resolve(relogin === "succeeds" ? Response.json(session("user-a", "2")) : Response.json({}, { status: 500 }));
      await change;
      assert.equal(await outcome, relogin === "succeeds" ? "ok" : 401);
      await tick();
      assert.equal(refreshes, 0); assert.equal(logouts, 0); assert.equal(logins, 2);
      assert.equal(s.auth().status, relogin === "succeeds" ? "authenticated" : "unauthenticated");
      assert.equal(s.token(), relogin === "succeeds" ? "user-a-access-2" : null);
      assert.deepEqual(reads, relogin === "succeeds" ? ["Bearer user-a-access-1", "Bearer user-a-access-2"] : ["Bearer user-a-access-1"]);
    } finally { login.resolve(Response.json({}, { status: 500 })); s.cleanup(); }
  });
}

async function setup(options = {}) {
  const state = [];
  const refs = [];
  const effectDeps = [];
  const effects = [];
  const cleanups = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effectIndex = 0;
  let stored = options.initialSession ?? null;
  let token = null;
  let refreshHandler;
  let refreshResets = 0;
  const writes = [];
  const routes = [];
  let linkListener;
  let invitationState = { invitation: options.pendingInvitation ?? null, notice: null };
  const invitationListeners = new Set();
  const pendingIntent = {
    getSnapshot: () => invitationState,
    subscribe: (listener) => { invitationListeners.add(listener); return () => invitationListeners.delete(listener); },
    hydrate: async () => {},
    remember: async (link) => {
      invitationState = link.status === "expired" ? { invitation: null, notice: "expired" }
        : { invitation: { code: link.code, expiresAt: link.expiresAt ?? Date.now() + 60_000, receivedAt: Date.now() }, notice: null };
      for (const listener of invitationListeners) listener();
    },
    clear: async () => { invitationState = { invitation: null, notice: null }; for (const listener of invitationListeners) listener(); },
  };
  const client = new QueryClient();
  let realClient;
  if (options.fetch) {
    const module = { exports: {} };
    const { outputText } = ts.transpileModule(readFileSync(new URL("../api/client.ts", import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const requireClient = (specifier) => specifier.endsWith("/relationshipCache")
      ? { getPrivateCacheEpoch: () => 0 } : { captureException() {}, createRequestId: () => "request-test" };
    vm.runInThisContext(`(function(require,module,exports,fetch,process,__DEV__){${outputText}\n})`)(
      requireClient, module, module.exports, options.fetch,
      { env: { EXPO_PUBLIC_API_URL: "https://unit.test" } }, false,
    );
    realClient = module.exports;
  }
  const api = {
    login: async ({ email }) => session(email), logout: async () => {},
    refreshSession: async () => session("user-a", "2"),
    ...realClient?.api,
    ...options.api,
  };
  const authApi = {
    setAccessToken(value) { token = value; realClient?.apiAuth.setAccessToken(value); },
    markReady() { realClient?.apiAuth.markReady(); }, resetReady() { realClient?.apiAuth.resetReady(); },
    resetRefresh() { refreshResets += 1; realClient?.apiAuth.resetRefresh(); },
    setRefreshHandler(handler) { refreshHandler = handler; realClient?.apiAuth.setRefreshHandler(handler); },
    setOnSessionLost(handler) { realClient?.apiAuth.setOnSessionLost(handler); },
  };
  const requireLocal = (specifier) => {
    if (specifier === "react") return {
      createContext: () => ({ Provider: "provider" }),
      useState: (initial) => {
        const index = stateIndex++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (value) => { state[index] = value; }];
      },
      useRef: (initial) => {
        const index = refIndex++;
        return refs[index] ??= { current: initial };
      },
      useEffect: (effect, deps) => {
        const index = effectIndex++;
        if (!effectDeps[index] || deps.some((value, i) => value !== effectDeps[index][i])) effects.push(effect);
        effectDeps[index] = deps;
      },
    };
    if (specifier === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }) };
    if (specifier === "expo-linking") return {
      addEventListener: (_type, listener) => { linkListener = listener; return { remove() {} }; },
      getInitialURL: async () => options.initialURL ? await options.initialURL : null,
    };
    if (specifier === "expo-router") return { router: { replace: (route) => routes.push(route) } };
    if (specifier.endsWith("/pendingInvitation")) return { pendingInvitation: pendingIntent };
    if (specifier.endsWith("/invitationLinks")) {
      const helper = { exports: {} };
      const helperCode = ts.transpileModule(readFileSync(new URL("../lib/invitationLinks.ts", import.meta.url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText;
      vm.runInThisContext(`(function(module,exports){${helperCode}\n})`)(helper, helper.exports);
      return helper.exports;
    }
    if (specifier.endsWith("/api/client")) return { api, apiAuth: authApi, ApiError: realClient?.ApiError ?? class extends Error {} };
    if (specifier.endsWith("/notifications")) return {
      getExpoPushToken: async () => options.pushToken ?? null,
      getClaimPushToken: async () => options.claimTokenResult ?? (options.pushToken
        ? { status: "ready", token: options.pushToken } : { status: "permission-required" }),
    };
    if (specifier.endsWith("/queryClient")) return { queryClient: client };
    if (specifier.endsWith("/relationshipCache")) return { clearSessionCache: () => client.clear() };
    if (specifier.endsWith("/session")) return {
      loadSession: async () => options.loadSession ? options.loadSession() : stored,
      isExpiringSoon: () => options.expiring ?? false,
      sessionFromResponse: (response) => structuredClone(response),
      saveSession: async (next) => {
        await options.beforeSave?.(next);
        stored = structuredClone(next);
        writes.push(next.user.id);
      },
      clearSession: async () => { stored = null; writes.push(null); },
    };
    throw new Error(`Unexpected import: ${specifier}`);
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL("./AuthContext.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports,__DEV__){${outputText}\n})`)(requireLocal, module, module.exports, false);
  function auth() {
    stateIndex = refIndex = effectIndex = 0;
    const value = module.exports.AuthProvider({ children: null }).props.value;
    for (const effect of effects.splice(0)) {
      const cleanup = effect();
      if (cleanup) cleanups.push(cleanup);
    }
    return value;
  }
  auth();
  await tick();
  if (options.autoSignIn !== false) await auth().signIn("user-a", "password");
  return {
    auth, api, refresh: () => refreshHandler(),
    token: () => token, stored: () => stored, writes,
    refreshResets: () => refreshResets,
    routes, invitation: () => invitationState,
    openLink: async (url) => { await linkListener({ url }); await tick(); },
    cleanup: () => { for (const cleanup of cleanups) cleanup(); client.clear(); },
  };
}

test("device account lookup distinguishes unavailable credentials from an absent account", async () => {
  let lookups = 0;
  const s = await setup({ autoSignIn: false, claimTokenResult: { status: "unavailable" }, api: {
    claimByDevice: async () => { lookups++; return {}; },
  } });
  try {
    assert.deepEqual(await s.auth().findClaimableAccount(), { status: "unavailable" });
    assert.equal(lookups, 0);
  } finally { s.cleanup(); }
});
test("a known claimable device returns an explicit found result", async () => {
  const challenge = { masked_email: "a***@example.test", claim_token: "local-test-token" };
  const s = await setup({ autoSignIn: false, pushToken: "device-token", api: { claimByDevice: async () => challenge } });
  try { assert.deepEqual(await s.auth().findClaimableAccount(), { status: "found", challenge }); }
  finally { s.cleanup(); }
});

for (const nextUser of [null, "user-b"]) {
  test(`a late user-a refresh cannot restore its session after ${nextUser ?? "logout"}`, async () => {
    const response = deferred();
    const s = await setup({ api: { refreshSession: () => response.promise } });
    try {
      const pending = s.refresh();
      assert.equal(s.auth().status, "refreshing");
      if (nextUser) await s.auth().signIn(nextUser, "password");
      else await s.auth().signOut();
      response.resolve(session("user-a", "2"));
      assert.equal(await pending, null);
      assert.equal(s.auth().session?.user.id ?? null, nextUser);
      assert.equal(s.token(), nextUser ? `${nextUser}-access-1` : null);
      assert.equal(s.stored()?.user.id ?? null, nextUser);
      assert.equal(s.auth().status, nextUser ? "authenticated" : "unauthenticated");
    } finally { s.cleanup(); }
  });
}

test("same-user refresh adopts the rotated token without invalidating its auth flight", async () => {
  const s = await setup();
  try {
    const resets = s.refreshResets();
    assert.equal(await s.refresh(), "user-a-access-2");
    assert.equal(s.auth().status, "authenticated");
    assert.equal(s.auth().session.refresh_token, "user-a-refresh-2");
    assert.equal(s.stored().refresh_token, "user-a-refresh-2");
    assert.equal(s.refreshResets(), resets);
  } finally { s.cleanup(); }
});

for (const nextUser of [null, "user-b"]) {
  test(`a refresh storage write cannot overwrite ${nextUser ?? "logout"} or restore authenticated status`, async () => {
    const save = deferred();
    const s = await setup({ beforeSave: (next) => next.access_token === "user-a-access-2" ? save.promise : undefined });
    try {
      const pendingRefresh = s.refresh();
      await tick();
      const boundary = nextUser ? s.auth().signIn(nextUser, "password") : s.auth().signOut();
      await tick();
      save.resolve();
      await boundary;
      assert.equal(await pendingRefresh, null);
      assert.equal(s.auth().session?.user.id ?? null, nextUser);
      assert.equal(s.token(), nextUser ? `${nextUser}-access-1` : null);
      assert.equal(s.stored()?.user.id ?? null, nextUser);
      assert.equal(s.auth().status, nextUser ? "authenticated" : "unauthenticated");
    } finally { save.resolve(); s.cleanup(); }
  });
}

test("logout drops the in-memory identity immediately and cannot later remove a new login", async () => {
  const logout = deferred();
  const s = await setup({ api: { logout: () => logout.promise } });
  try {
    const pendingLogout = s.auth().signOut();
    assert.equal(s.auth().session, null);
    await s.auth().signIn("user-b", "password");
    logout.resolve();
    await pendingLogout;
    assert.equal(s.auth().session.user.id, "user-b");
    assert.equal(s.token(), "user-b-access-1");
    assert.equal(s.stored().user.id, "user-b");
    assert.equal(s.auth().status, "authenticated");
  } finally { logout.resolve(); s.cleanup(); }
});

for (const nextUser of [null, "user-b"]) {
  for (const failed of [false, true]) {
    test(`a ${failed ? "failed" : "successful"} hydration refresh cannot change ${nextUser ?? "logout"}`, async () => {
      const response = deferred();
      const s = await setup({
        initialSession: session("user-a"), expiring: true, autoSignIn: false,
        api: { refreshSession: () => response.promise },
      });
      try {
        assert.equal(s.auth().session.user.id, "user-a");
        if (nextUser) await s.auth().signIn(nextUser, "password");
        else await s.auth().signOut();
        if (failed) response.reject(new Error("expired refresh"));
        else response.resolve(session("user-a", "2"));
        await tick();
        assert.equal(s.auth().session?.user.id ?? null, nextUser);
        assert.equal(s.token(), nextUser ? `${nextUser}-access-1` : null);
        assert.equal(s.stored()?.user.id ?? null, nextUser);
        assert.equal(s.auth().status, nextUser ? "authenticated" : "unauthenticated");
      } finally { response.resolve(session("user-a", "2")); s.cleanup(); }
    });
  }
}

test("a late stored session cannot replace a login that completed during hydration", async () => {
  const loaded = deferred();
  const s = await setup({ autoSignIn: false, loadSession: () => loaded.promise });
  try {
    await s.auth().signIn("user-b", "password");
    loaded.resolve(session("user-a"));
    await tick();
    assert.equal(s.auth().session.user.id, "user-b");
    assert.equal(s.token(), "user-b-access-1");
    assert.equal(s.stored().user.id, "user-b");
  } finally { loaded.resolve(null); s.cleanup(); }
});

test("an unmounted provider cannot adopt a late hydration refresh", async () => {
  const response = deferred();
  const s = await setup({
    initialSession: session("user-a"), expiring: true, autoSignIn: false,
    api: { refreshSession: () => response.promise },
  });
  s.cleanup();
  response.resolve(session("user-a", "2"));
  await tick();
  assert.equal(s.token(), "user-a-access-1");
  assert.equal(s.stored().access_token, "user-a-access-1");
  assert.equal(s.writes.length, 0);
});

test("the current hydration refresh adopts and stores its rotated session", async () => {
  const s = await setup({ initialSession: session("user-a"), expiring: true, autoSignIn: false });
  try {
    assert.equal(s.auth().status, "authenticated");
    assert.equal(s.token(), "user-a-access-2");
    assert.equal(s.stored().refresh_token, "user-a-refresh-2");
  } finally { s.cleanup(); }
});

test("an unauthorized device removal after logout cannot restart the session-lost logout loop", async () => {
  let unregisters = 0;
  const s = await setup({
    pushToken: "test-device-token",
    fetch: async (url) => {
      if (url.endsWith("/auth/login")) return Response.json(session("user-a"));
      if (url.includes("/devices/")) {
        unregisters += 1;
        // Bound a regression so the failing test does not create an endless loop.
        return Response.json({}, { status: unregisters < 3 ? 401 : 200 });
      }
      return Response.json({});
    },
  });
  try {
    await s.auth().signOut();
    await tick();
    await tick();
    assert.equal(unregisters, 1);
    assert.equal(s.auth().status, "unauthenticated");
    assert.equal(s.token(), null);
  } finally { s.cleanup(); }
});

test("an authenticated request with failed refresh still drops its session once", async () => {
  let unregisters = 0;
  const s = await setup({
    pushToken: "test-device-token",
    fetch: async (url) => {
      if (url.endsWith("/auth/login")) return Response.json(session("user-a"));
      if (url.endsWith("/auth/logout")) return Response.json({});
      if (url.includes("/devices/")) unregisters += 1;
      return Response.json({}, { status: 401 });
    },
  });
  try {
    await assert.rejects(s.api.listMemories(), { status: 401 });
    await tick();
    assert.equal(unregisters, 1);
    assert.equal(s.auth().session, null);
    assert.equal(s.auth().status, "unauthenticated");
    assert.equal(s.token(), null);
    assert.equal(s.stored(), null);
  } finally { s.cleanup(); }
});

test("logout device cleanup retains user-a's token and a late 401 leaves user-b signed in", async () => {
  const response = deferred();
  let cleanupToken;
  let refreshes = 0;
  let logouts = 0;
  const s = await setup({
    pushToken: "test-device-token",
    fetch: async (url, init) => {
      if (url.endsWith("/auth/login")) return Response.json(session(JSON.parse(init.body).email));
      if (url.endsWith("/auth/logout")) logouts += 1;
      if (url.endsWith("/auth/refresh")) refreshes += 1;
      if (url.includes("/devices/")) {
        cleanupToken = init.headers.Authorization;
        return response.promise;
      }
      return Response.json({});
    },
  });
  try {
    await s.auth().signOut();
    await tick();
    assert.equal(cleanupToken, "Bearer user-a-access-1");
    await s.auth().signIn("user-b", "password");
    response.resolve(Response.json({}, { status: 401 }));
    await tick();
    assert.equal(refreshes, 0);
    assert.equal(logouts, 1);
    assert.equal(s.auth().session.user.id, "user-b");
    assert.equal(s.token(), "user-b-access-1");
    assert.equal(s.stored().user.id, "user-b");
    assert.equal(s.auth().status, "authenticated");
  } finally { response.resolve(Response.json({})); s.cleanup(); }
});
