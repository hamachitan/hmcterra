import { XMLParser, XMLValidator } from "fast-xml-parser";

type RpcValue =
  | string
  | number
  | boolean
  | null
  | RpcValue[]
  | { [key: string]: RpcValue };

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function encodeRpcValue(value: RpcValue): string {
  let body: string;
  if (value === null) body = "<nil/>";
  else if (typeof value === "string") {
    body = `<string>${escapeXml(value)}</string>`;
  } else if (typeof value === "boolean") body = `<boolean>${+value}</boolean>`;
  else if (typeof value === "number") body = `<int>${value}</int>`;
  else if (Array.isArray(value)) {
    body = `<array><data>${value.map(encodeRpcValue).join("")}</data></array>`;
  } else {
    body = `<struct>${
      Object.entries(value).map(([name, item]) =>
        `<member><name>${escapeXml(name)}</name>${
          encodeRpcValue(item)
        }</member>`
      ).join("")
    }</struct>`;
  }
  return `<value>${body}</value>`;
}

interface XmlValue {
  string?: string;
  int?: string;
  i4?: string;
  i8?: string;
  double?: string;
  boolean?: string;
  nil?: string;
  "dateTime.iso8601"?: string;
  array?: { data: { value?: XmlValue | XmlValue[] } | string };
  struct?: { member?: XmlMember | XmlMember[] } | string;
}
interface XmlMember {
  name: string;
  value: XmlValue;
}
const asArray = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

function decode(value: XmlValue | string): RpcValue {
  if (typeof value === "string") return value;
  if ("nil" in value) return null;
  if (value.string !== undefined) return value.string;
  if (value.boolean !== undefined) return value.boolean === "1";
  const number = value.int ?? value.i4 ?? value.i8 ?? value.double;
  if (number !== undefined) return Number(number);
  if (value["dateTime.iso8601"]) return value["dateTime.iso8601"];
  if (value.array) {
    const data = value.array.data;
    return typeof data === "string" ? [] : asArray(data.value).map(decode);
  }
  if (value.struct !== undefined) {
    return typeof value.struct === "string" ? {} : Object.fromEntries(
      asArray(value.struct.member).map((
        member,
      ) => [member.name, decode(member.value)]),
    );
  }
  throw new Error("Unsupported XML-RPC value");
}

export function decodeRpcResponse(xml: string): RpcValue {
  if (xml.includes("<!DOCTYPE") || XMLValidator.validate(xml) !== true) {
    throw new Error("Invalid XML-RPC response");
  }
  const parsed = new XMLParser({ parseTagValue: false }).parse(xml) as {
    methodResponse?: {
      params?: { param: { value: XmlValue } };
      fault?: { value: XmlValue };
    };
  };
  if (parsed.methodResponse?.fault) {
    throw new Error(
      `XML-RPC fault: ${
        JSON.stringify(decode(parsed.methodResponse.fault.value))
      }`,
    );
  }
  const value = parsed.methodResponse?.params?.param?.value;
  if (value === undefined) throw new Error("Missing XML-RPC result");
  return decode(value);
}

export async function kojiCall<T>(
  method: string,
  args: RpcValue[] = [],
  kwargs: Record<string, RpcValue> = {},
): Promise<T> {
  const params = Object.keys(kwargs).length
    ? [...args, { ...kwargs, __starstar: true }]
    : args;
  const response = await fetch("https://koji.fedoraproject.org/kojihub", {
    method: "POST",
    headers: { "Content-Type": "text/xml", "User-Agent": "hmcterra" },
    signal: AbortSignal.timeout(20_000),
    body:
      `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${
        params.map((value) => `<param>${encodeRpcValue(value)}</param>`).join(
          "",
        )
      }</params></methodCall>`,
  });
  if (!response.ok) throw new Error(`Koji HTTP ${response.status}`);
  return decodeRpcResponse(await response.text()) as T;
}
