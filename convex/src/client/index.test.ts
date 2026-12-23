import { afterEach, expect, test, vi } from "vitest";
import { Autumn } from "./index.js";
import { components, initConvexTest } from "./setup.test.js";

const identify = async () => ({
  customerId: "test-customer",
  customerData: { name: "A" },
});
const options = {
  identify,
  secretKey: "test-key",
  url: "https://example.invalid/v1",
};
const client = new Autumn(components.autumn, options);

afterEach(() => {
  vi.unstubAllGlobals();
});

test("lists products from a Convex context with the customer in the query", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    Response.json({ list: [new Request(input).url] })
  );
  vi.stubGlobal("fetch", fetch);
  await initConvexTest().run(async (ctx) => {
    expect(await client.products.list(ctx)).toEqual({
      data: {
        list: [
          "https://example.invalid/v1/products_beta?customer_id=test-customer",
        ],
      },
      error: null,
      statusCode: 200,
    });
  });
});

test("keeps the old version, identity and user property keys", async () => {
  let sent: Request | undefined;
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      sent = new Request(input, init);
      return Response.json({ customer_id: "test-customer" }, { status: 201 });
    }
  );
  expect(
    await client.track(
      {},
      { featureId: "msg", value: 0, properties: { keepCase: true } }
    )
  ).toEqual({
    data: { customer_id: "test-customer" },
    error: null,
    statusCode: 201,
  });
  expect(sent?.method).toBe("POST");
  expect(sent?.headers.get("authorization")).toBe("Bearer test-key");
  expect(sent?.headers.get("x-api-version")).toBe("1.2");
  expect(await sent?.json()).toEqual({
    feature_id: "msg",
    value: 0,
    properties: { keepCase: true },
    customer_id: "test-customer",
    customer_data: { name: "A" },
  });
});

test.each([400, 401, 429, 500, 503])(
  "check returns the %i error without granting access or retrying",
  async (status) => {
    const error = { code: "blocked", message: "denied" };
    const fetch = vi.fn(async () => Response.json(error, { status }));
    vi.stubGlobal("fetch", fetch);
    expect(await client.check({}, { featureId: "f" })).toEqual({
      data: null,
      error,
      statusCode: status,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  }
);

test("network failures are serializable and do not repeat billing calls", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetch);
  expect(await client.attach({}, { productId: "pro" })).toEqual({
    data: null,
    error: { code: "unknown_error", message: "offline" },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("invalid JSON is never treated as a successful check", async () => {
  vi.stubGlobal("fetch", async () => new Response("invalid"));
  expect(await client.check({}, { featureId: "f" })).toMatchObject({
    data: null,
    error: { code: "unknown_error" },
  });
});

test("missing identity blocks private calls and permits anonymous catalog access", async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    Response.json({ url: new Request(input).url })
  );
  vi.stubGlobal("fetch", fetch);
  const anon = new Autumn(components.autumn, {
    ...options,
    identify: async () => null,
  });
  await expect(anon.customers.delete({})).rejects.toThrow(
    "No customer identifier"
  );
  expect(fetch).not.toHaveBeenCalled();
  expect((await anon.products.list({})).data).toEqual({
    url: "https://example.invalid/v1/products_beta",
  });
});

test("explicit getAuthParams callers retain the complete old SDK", async () => {
  const { autumn, identifierOpts } = await client.getAuthParams({ ctx: {} });
  expect(identifierOpts).toEqual(await identify());
  expect(typeof autumn.features.list).toBe("function");
  expect(typeof autumn.customers.create).toBe("function");
});

test("respects an application override of getAuthParams", async () => {
  const custom = new Autumn(components.autumn, options);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { autumn } = await client.getAuthParams({ ctx: {} });
  const data = {
    allowed: true,
    customer_id: "override",
    feature_id: "f",
    product_id: "pro",
    required_balance: 1,
  };
  const check = vi
    .spyOn(autumn, "check")
    .mockResolvedValue({ data, error: null });
  vi.spyOn(custom, "getAuthParams").mockResolvedValue({
    autumn,
    identifierOpts: { customerId: "override" },
  });

  const result = await custom.check({}, { featureId: "f" });
  expect(check).toHaveBeenCalledExactlyOnceWith({
    customer_id: "override",
    feature_id: "f",
  });
  expect(result).toEqual({ data, error: null });
  expect(fetch).not.toHaveBeenCalled();
});
