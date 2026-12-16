import { describe, expect, it } from "vitest";
import { PROVINCES, findProvinces } from "../src/provinces";

describe("findProvinces", () => {
  it("lists every province when nothing is typed", () => {
    expect(findProvinces("  ")).toEqual(PROVINCES);
  });
  it("puts names that start with the typed text first", () => {
    const found = findProvinces("ชล");
    expect(found[0]).toBe("ชลบุรี");
  });
  it("finds a name by a part in the middle", () => {
    expect(findProvinces("บุรี")).toContain("ชลบุรี");
  });
  it("ignores จ. and จังหวัด in front", () => {
    expect(findProvinces("จ.ชลบุรี")).toEqual(["ชลบุรี"]);
    expect(findProvinces("จังหวัด ชลบุรี")).toEqual(["ชลบุรี"]);
  });
  it("ignores จ in front with a space and no dot", () => {
    expect(findProvinces("จ กทม")).toEqual(["กรุงเทพมหานคร"]);
    expect(findProvinces("จ ชลบุรี")).toEqual(["ชลบุรี"]);
    expect(findProvinces("จัน")[0]).toBe("จันทบุรี");
  });
  it("knows โคราช", () => {
    expect(findProvinces("โคราช")).toEqual(["นครราชสีมา"]);
  });
  it("knows short forms", () => {
    expect(findProvinces("กทม")).toEqual(["กรุงเทพมหานคร"]);
    expect(findProvinces("อยุธยา")[0]).toBe("พระนครศรีอยุธยา");
  });
  it("finds nothing for text in no name", () => {
    expect(findProvinces("xyz")).toEqual([]);
  });
});
