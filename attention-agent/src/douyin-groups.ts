// Resolve only against the authenticated account's group catalog. An unknown
// explicit ID must never silently fall back to the default group.
export function selectDouyinGroup<T extends { groupId: string }>(
  groups: readonly T[],
  requestedId: string | undefined,
  defaultId: string | undefined,
): T {
  const id = requestedId ?? defaultId;
  if (!id) throw new Error("请先从群聊列表选择 groupId");
  const group = groups.find((item) => item.groupId === id);
  if (!group)
    throw new Error("请求的群不在当前账号的群聊列表中，请刷新列表核对");
  return group;
}
