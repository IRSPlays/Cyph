import { expect, it } from "vitest";
import { Resource } from "./store";

it("shows a copy the server just sent, and a slower older answer never replaces it", async () => {
  let give: (v: string) => void = () => {};
  const r = new Resource<string>("k", [], () => new Promise((ok) => { give = ok; }));
  const asked = r.refresh();
  r.put("new");
  expect(r.get()).toMatchObject({ data: "new", loading: false, ready: true });
  give("old");
  await asked;
  expect(r.get().data).toBe("new");
});
