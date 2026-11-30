import { mocked as mockedTestFunction } from "@/test/bun-test-compat";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "bun:test";
import { operatorWorkQueueOptions } from "./useOperatorQueries";
import * as operatorApi from "../api/operator";

vi.mock("../api/operator", () => ({ fetchOperatorWorkQueue: vi.fn() }));

describe("operator work-queue query", () => {
  it("uses the deterministic operator key", () => {
    expect(operatorWorkQueueOptions().queryKey).toEqual(["operator", "work-queue"]);
  });

  it("forwards cancellation to the API boundary", async () => {
    mockedTestFunction(operatorApi.fetchOperatorWorkQueue).mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await client.fetchQuery(operatorWorkQueueOptions());
    expect(mockedTestFunction(operatorApi.fetchOperatorWorkQueue).mock.calls[0][0]).toBeInstanceOf(AbortSignal);
  });
});
