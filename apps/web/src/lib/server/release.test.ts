import { describe, expect, it } from "vitest";
import { changesSince, parseChanges, registryParts } from "./release";

describe("release helpers", () => {
  it("parses the registry setting", () => {
    expect(registryParts(undefined)).toEqual({ host: "ghcr.io", namespace: "neofinn" });
    expect(registryParts("ghcr.io/Acme/")).toEqual({ host: "ghcr.io", namespace: "acme" });
    expect(registryParts("registry.example.com:5000/team/sub")).toEqual({ host: "registry.example.com:5000", namespace: "team/sub" });
    expect(registryParts("not a registry")).toEqual({ host: "ghcr.io", namespace: "neofinn" });
  });
  it("reads the changes label", () => {
    expect(parseChanges('["abc1234 New", "def5678 Old"]')).toEqual(["abc1234 New", "def5678 Old"]);
    expect(parseChanges("nope")).toEqual([]);
    expect(parseChanges(undefined)).toEqual([]);
  });
  it("lists only what's newer than the running version", () => {
    const list = ["c3 Third", "b2 Second", "a1 First"];
    expect(changesSince(list, "b2")).toEqual(["c3 Third"]);
    expect(changesSince(list, "zz")).toEqual(list);
    expect(changesSince(list, null)).toEqual(list);
  });
});
