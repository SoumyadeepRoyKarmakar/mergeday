import { test } from "node:test";
import assert from "node:assert/strict";
import { ignoreRepository } from "../src/settings.js";

test("adding a repository to the skip setting normalizes and deduplicates it", () => {
  assert.deepEqual(ignoreRepository(["Other/Repo", "OWNER/REPO"], "owner/repo"), ["other/repo", "owner/repo"]);
  assert.deepEqual(ignoreRepository([], "  New/Project  "), ["new/project"]);
});
