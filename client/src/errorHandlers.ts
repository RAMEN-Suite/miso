import type { App } from "vue";
import { useAppStore } from "./store/app";
import { getErrorMessage } from "./utils/helper/error";

/**
 * Installs the safety net for errors no caller handled: errors inside components (rendering, hooks, watchers, event
 * handlers), which Vue catches itself, and rejected promises outside Vue. Both are logged and shown in a toast.
 *
 * @param {App} app - The Vue app.
 * @returns {void} This function does not return any value.
 */
export function installErrorHandlers(app: App): void {
  app.config.errorHandler = (error: unknown) => {
    showUnhandledError(error);
  };

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    // The error is logged by `showUnhandledError`, so the browser's own "Uncaught (in promise)" line is suppressed
    event.preventDefault();
    showUnhandledError(event.reason);
  });
}

/**
 * Logs an error no caller handled and shows it in a toast.
 *
 * @param {unknown} error - The error.
 * @returns {void} This function does not return any value.
 */
function showUnhandledError(error: unknown): void {
  console.error("Unhandled error:", error);
  useAppStore().addToastMessage({
    severity: "error",
    summary: "Something went wrong",
    detail: getErrorMessage(error, "An unexpected error occurred."),
    life: 8000,
  });
}
