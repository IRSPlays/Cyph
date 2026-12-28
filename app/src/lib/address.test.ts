import { describe, expect, it, vi } from "vitest";
import { offPublic, via } from "./address";
import type { Settings } from "./types";

const base: Settings = { paired: true, host: "192.168.0.149:8443", device_name: "p", fp: "f", device_id: "d" };

describe("the server address", () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  it("offers the internet address only when the app cannot switch by itself", () => {
    expect(offPublic(base, "1.2.3.4:9")).toBe(true);
    expect(offPublic({ ...base, lan: base.host, public: "1.2.3.4:9" }, "1.2.3.4:9")).toBe(false);
  });
  it("says which way it is connected", () => {
    const s = { ...base, lan: "192.168.0.149:8443", public: "1.2.3.4:9" };
    expect(via({ ...s, using: s.lan })).toBe("home Wi-Fi");
    expect(via({ ...s, using: s.public })).toBe("internet");
    expect(via(base)).toBe("");
  });
});
