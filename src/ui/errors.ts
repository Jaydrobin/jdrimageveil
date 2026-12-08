import type { ExceptionInputError } from "../storage/exceptions";
import { MAX_EXCEPTIONS } from "../storage/schema";
import { StorageError } from "../storage/store";
import type { MessageKey, TextArg } from "./i18n";

export interface Text {
  key: MessageKey;
  args: TextArg[];
}

const INPUT_ERRORS: Record<ExceptionInputError, MessageKey> = {
  empty: "inputEmpty",
  invalid: "inputInvalid",
  "not-http": "inputNotHttp",
  "not-host-only": "inputNotHostOnly",
  "wildcard-too-broad": "inputWildcardTooBroad",
  "wildcard-ip": "inputWildcardIp",
};

export function inputErrorText(reason: ExceptionInputError): Text {
  return { key: INPUT_ERRORS[reason], args: [] };
}

// addException reports the input reason as the message of an invalid-value error.
export function errorText(error: unknown): Text {
  if (!(error instanceof StorageError)) return { key: "errorWriteFailed", args: [] };
  switch (error.code) {
    case "newer-schema":
      return { key: "errorNewerSchema", args: [] };
    case "too-many-exceptions":
      return { key: "errorTooManyExceptions", args: [MAX_EXCEPTIONS] };
    case "stale-revision":
      return { key: "errorStaleRevision", args: [] };
    case "invalid-value":
      return Object.hasOwn(INPUT_ERRORS, error.message) ? inputErrorText(error.message as ExceptionInputError) : { key: "errorInvalidValue", args: [] };
    default:
      return { key: "errorWriteFailed", args: [] };
  }
}
