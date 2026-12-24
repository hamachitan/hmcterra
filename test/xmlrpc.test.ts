import { afterEach, expect, test, vi } from "vitest";
import {
  decodeRpcResponse,
  encodeRpcValue,
  kojiCall,
} from "../src/utils/xmlrpc.ts";

afterEach(() => vi.unstubAllGlobals());

const response = (value: string) =>
  `<?xml version="1.0"?><methodResponse><params><param>${value}</param></params></methodResponse>`;

test("decodes independent Koji-shaped XML, preserving package names", () => {
  const xml = response(`<value><array><data><value><struct>
    <member><name>id</name><value><int>1088</int></value></member>
    <member><name>name</name><value><string>001&amp;bash</string></value></member>
    <member><name>active</name><value><boolean>1</boolean></value></member>
    <member><name>epoch</name><value><nil/></value></member>
  </struct></value></data></array></value>`);
  expect(decodeRpcResponse(xml)).toEqual([
    { id: 1088, name: "001&bash", active: true, epoch: null },
  ]);
});

test("round-trips nested values and empty arrays", () => {
  for (
    const value of [null, [], {}, false, 1, "a<&", {
      builds: [{ name: "bash" }],
    }]
  ) {
    expect(decodeRpcResponse(response(encodeRpcValue(value)))).toEqual(value);
  }
});

test("rejects faults, non-XML, malformed XML and entity declarations", () => {
  expect(() =>
    decodeRpcResponse(
      "<methodResponse><fault><value><string>bad regex</string></value></fault></methodResponse>",
    )
  )
    .toThrow("XML-RPC fault");
  expect(() => decodeRpcResponse("<html>unavailable</html>")).toThrow(
    "Missing",
  );
  expect(() => decodeRpcResponse("<value>")).toThrow("Invalid");
  expect(() => decodeRpcResponse('<!DOCTYPE x [<!ENTITY a "b">]><x/>')).toThrow(
    "Invalid",
  );
});

test("sends Koji keyword arguments using __starstar and rejects HTTP failures", async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(response("<value><int>1</int></value>")),
  );
  vi.stubGlobal("fetch", fetch);
  expect(await kojiCall("listBuilds", [], { state: 1 })).toBe(1);
  const request = fetch.mock.calls[0][1];
  expect(request.method).toBe("POST");
  expect(request.body).toContain(
    "<name>__starstar</name><value><boolean>1</boolean>",
  );
  expect(request.signal).toBeInstanceOf(AbortSignal);
  fetch.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
  await expect(kojiCall("getPackage", ["bash"])).rejects.toThrow(
    "Koji HTTP 503",
  );
});
