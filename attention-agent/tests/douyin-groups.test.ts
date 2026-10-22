import test from "node:test";
import assert from "node:assert/strict";
import { selectDouyinGroup } from "../src/douyin-groups.js";

test("显式选择不同群，未知 ID 不回落默认群，旧调用保留默认群", () => {
  const groups = [
    { groupId: "7654472481528398385" },
    { groupId: "7654472481528398386" },
  ];
  assert.equal(
    selectDouyinGroup(groups, groups[1]!.groupId, groups[0]!.groupId),
    groups[1],
  );
  assert.equal(
    selectDouyinGroup(groups, undefined, groups[0]!.groupId),
    groups[0],
  );
  assert.throws(
    () => selectDouyinGroup(groups, "999", groups[0]!.groupId),
    /不在当前账号/,
  );
  assert.throws(
    () => selectDouyinGroup([], undefined, undefined),
    /选择 groupId/,
  );
});
