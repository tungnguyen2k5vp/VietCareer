import assert from "node:assert/strict";
import test from "node:test";
import { acknowledgeProfile, isProfileDirty, rebaseProfile, receiveProfile } from "../src/lib/profile-draft";
import type { Profile } from "../src/lib/contracts";
const base: Profile = { id:"v1",version:1,createdAt:"",displayName:"Fixture",email:"",phone:"",location:"",headline:"Old",targetRole:"",workPreference:"",salaryExpectation:"",links:"",claims:[] };
test("server refresh preserves dirty fields; explicit rebase updates unchanged fields", () => {
  const draft = { ...base, headline:"Typing" };
  const server = { ...base, id:"v2", version:2, phone:"123" };
  const state = receiveProfile({base,draft},server);
  assert.equal(state.draft.headline,"Typing"); assert.equal(state.base.version,1);
  assert.equal(state.incoming?.version,2);
  assert.deepEqual(rebaseProfile(base,draft,server),{...server,headline:"Typing"});
  const newer = receiveProfile(state, { ...server, id: "v3", version: 3 });
  assert.equal(receiveProfile(newer, server), newer);
});
test("delayed save acknowledgement preserves typing and newer server snapshot", () => {
  const submitted = {...base,headline:"Submitted"};
  const saved = {...submitted,id:"v2",version:2};
  const newer = {...saved,id:"v3",version:3,phone:"999"};
  const state = acknowledgeProfile({base,draft:{...submitted,headline:"Still typing"},incoming:newer},submitted,saved);
  assert.equal(state.draft.headline,"Still typing"); assert.equal(state.base.version,2);
  assert.equal(state.incoming?.version,3); assert.equal(isProfileDirty(state),true);
  assert.deepEqual(receiveProfile({base,draft:base},newer),{base:newer,draft:newer});
  assert.deepEqual(acknowledgeProfile({base,draft:submitted,incoming:saved},submitted,saved),{base:saved,draft:saved,incoming:undefined});
});
