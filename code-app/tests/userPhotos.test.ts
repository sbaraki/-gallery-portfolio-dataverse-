import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { clearPhotoCache, findUser, getUserPhoto, setPhotoFetcher } from "../src/data/userPhotos.ts";
import type { User } from "../src/domain/types.ts";

describe("userPhotos", () => {
  beforeEach(() => {
    setPhotoFetcher(undefined);
    clearPhotoCache();
  });

  it("returns undefined when no fetcher is registered", async () => {
    const res = await getUserPhoto("alex@museum.org");
    assert.equal(res, undefined);
  });

  it("dedupes concurrent fetches and caches results", async () => {
    let calls = 0;
    setPhotoFetcher(async (id) => {
      calls++;
      return `data:image/png;base64,photo-${id}`;
    });
    const [a, b] = await Promise.all([
      getUserPhoto("Alex@museum.org"),
      getUserPhoto("alex@museum.org")
    ]);
    assert.equal(a, "data:image/png;base64,photo-Alex@museum.org");
    assert.equal(b, a);
    assert.equal(calls, 1);

    const c = await getUserPhoto("ALEX@MUSEUM.ORG");
    assert.equal(c, a);
    assert.equal(calls, 1);
  });

  it("caches errors as misses without throwing", async () => {
    let calls = 0;
    setPhotoFetcher(async () => {
      calls++;
      throw new Error("404");
    });
    assert.equal(await getUserPhoto("nobody@museum.org"), undefined);
    assert.equal(await getUserPhoto("nobody@museum.org"), undefined);
    assert.equal(calls, 1);
  });

  it("finds users by id, email, or case-insensitive name", () => {
    const users: User[] = [
      { id: "u1", name: "Avery Chen", email: "avery@museum.org" },
      { id: "u2", name: "Elena Ortiz", email: "elena@museum.org" }
    ];
    assert.equal(findUser(users, "u1")?.name, "Avery Chen");
    assert.equal(findUser(users, "ELENA@MUSEUM.ORG")?.id, "u2");
    assert.equal(findUser(users, " avery chen ")?.id, "u1");
    assert.equal(findUser(users, "unknown"), undefined);
  });
});
