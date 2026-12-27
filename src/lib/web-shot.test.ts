import { describe, expect, it } from "vitest";
import { isPrivateIp, isPublicUrl } from "./web-shot";

describe("screenshots of outside webpages only reach the public internet", () => {
  it("knows private, loopback, link-local and internal addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.17.0.2", "192.168.1.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"]) expect(isPrivateIp(ip)).toBe(false);
  });

  it("refuses addresses that aren't public web pages, without looking them up", async () => {
    for (const u of ["file:///etc/passwd", "http://localhost:3000", "http://postgres:5432", "http://127.0.0.1/", "http://[::1]/", "http://user:pw@example.com/", "ftp://example.com/", "http://169.254.169.254/latest/meta-data", "not a url"]) expect(await isPublicUrl(u)).toBe(false);
  });
});
