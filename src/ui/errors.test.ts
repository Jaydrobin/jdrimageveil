import { describe, expect, it } from "vitest";
import { MAX_EXCEPTIONS } from "../storage/schema";
import { StorageError } from "../storage/store";
import { errorText } from "./errors";

describe("errorText", () => {
  it.each([
    [new StorageError("newer-schema"), "errorNewerSchema", []],
    [new StorageError("too-many-exceptions"), "errorTooManyExceptions", [MAX_EXCEPTIONS]],
    [new StorageError("invalid-value", "wildcard-too-broad"), "inputWildcardTooBroad", []],
    [new StorageError("invalid-value", "not-http"), "inputNotHttp", []],
    [new StorageError("invalid-value"), "errorInvalidValue", []],
    [new StorageError("invalid-value", "constructor"), "errorInvalidValue", []],
    [new StorageError("write-failed", "QUOTA_BYTES"), "errorWriteFailed", []],
    [new StorageError("stale-revision"), "errorStaleRevision", []],
    [new Error("boom"), "errorWriteFailed", []],
  ])("maps %s", (error, key, args) => {
    expect(errorText(error)).toEqual({ key, args });
  });
});
