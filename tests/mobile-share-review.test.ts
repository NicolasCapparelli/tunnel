import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pending: [] as object[],
  events: new Map<string, () => void>(),
  resume: undefined as undefined | ((value: string) => void),
  remove: vi.fn(),
}));
vi.mock("../apps/mobile/src/files", () => ({ wireQuanta: vi.fn() }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  PermissionsAndroid: {},
  AppState: { addEventListener: (_: string, callback: (value: string) => void) => {
    state.resume = callback;
    return { remove: state.remove };
  } },
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({
  takeReviewShares: () => JSON.stringify(state.pending.splice(0)),
  addListener: (name: string, callback: () => void) => {
    state.events.set(name, callback);
    return { remove: state.remove };
  },
}) }));

it("consumes startup shares and repeated foreground shares once, with notes and files intact", async () => {
  const { subscribeReviewShares } = await import("../apps/mobile/src/connection");
  const first = { id: "share-first", text: "a note", attachments: [{ uri: "file:///private/photo", name: "photo.jpg" }] };
  state.pending.push(first);
  const receive = vi.fn();
  const stop = subscribeReviewShares(receive);
  expect(receive).toHaveBeenCalledTimes(1);
  expect(receive.mock.calls[0][0]).toEqual(first);
  const second = { id: "share-next", text: "another share" };
  state.pending.push(second);
  state.events.get("onReviewShare")!();
  state.resume!("active");
  expect(receive.mock.calls.map(([q]) => q)).toEqual([first, second]);
  // A share is still recovered on resume if no event reached JS.
  state.pending.push({ id: "share-resume", text: "resume" });
  state.resume!("active");
  expect(receive).toHaveBeenCalledTimes(3);
  stop();
  expect(state.remove).toHaveBeenCalledTimes(2);
});
