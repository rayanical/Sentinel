import { describe, expect, test } from "bun:test";
import { reverseGeocode } from "./reverse-geocoding";

describe("wallet reverse geocoding", () => {
  test("projects provider output into bounded location context", async () => {
    let request: Request | undefined;
    const result = await reverseGeocode(47.66381, -122.31295, {
      fetch: async (input, init) => {
        request = new Request(input, init);
        return Response.json({
          address: {
            city: "Seattle",
            country_code: "us",
            postcode: "98105",
            state: "Washington",
            suburb: "University District",
          },
          display_name:
            "University District, Seattle, Washington, United States",
        });
      },
      provider: "nominatim",
    });

    expect(request?.headers.get("User-Agent")).toContain("Sentinel");
    expect(result).toEqual({
      city: "Seattle",
      country: "US",
      neighborhood: "University District",
      placeLabel: "University District, Seattle, Washington, US",
      postalCode: "98105",
      provider: "nominatim",
      region: "Washington",
    });
  });
});
