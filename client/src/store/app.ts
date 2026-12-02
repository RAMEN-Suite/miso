import { readonly, ref } from "vue";
import ApiService from "../services/api";
import { useConfigStore } from "./config";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { ToastMessageOptions, ToastServiceMethods } from "primevue";
import ApiError from "../errors/api.error";
import AppError from "../errors/app.error";
import ConfigValidationError from "../errors/configValidation.error";
import { parseMisoConfig } from "../schemas/misoConfig.schema";

const { initializeConfig } = useConfigStore();

// Data
const api: ApiService = new ApiService();

// Modals anywhere in the app are set to this variable
const activeModal = ref<DynamicDialogInstance | null>(null);

// App-wide toast service
const toast = ref<ToastServiceMethods | null>(null);

// Fetch status
const isFetching = ref<boolean>(false);
const error = ref<Error | null>(null);

/**
 * Returns an object containing methods for fetching data from the API and initializing the application.
 *
 * The object contains the following methods:
 *   - `fetchAndInitializeConfig`: Fetches the Miso config and initializes the config store with it.
 *   - `initializeApp`: Initializes the application by fetching the config etc.
 *
 * The object also contains the following properties:
 *   - `api`: The API instance.
 *   - `error`: The error of the last operation.
 *   - `isFetching`: Whether the store is currently fetching data.
 */
export function useAppStore() {
  /**
   * Adds a toast message to the toast service.
   *
   * @param {ToastMessageOptions} params - The options for the toast message to add.
   * @returns {void} This function does not return any value.
   */
  function addToastMessage(params: ToastMessageOptions): void {
    if (!toast.value) {
      console.warn("Toast service is not registered yet.");
      return;
    }

    toast.value.add(params);
  }

  /**
   * Sets the active modal instance to the provided PrimeVue DynamicDialog instance.
   *
   * Typically called when a modal is opened.
   *
   * @param {DynamicDialogInstance} instance - The modal instance to set as active.
   * @returns {void} This function does not return any value.
   */
  function createModalInstance(instance: DynamicDialogInstance): void {
    activeModal.value = instance;
  }

  /**
   * Destroys the active modal instance.
   *
   * Typically called when a modal is closed.
   *
   * @returns {void} This function does not return any value.
   */
  function destroyModalInstance(): void {
    activeModal.value = null;
  }

  /**
   * Fetches the Miso config, validates it and initializes the config store with it.
   *
   * @returns {Promise<void>} A promise that resolves when the operation is complete.
   * @throws {ConfigValidationError} If the config has problems, found by the server or by the client's checks.
   */
  async function fetchAndInitializeConfig(): Promise<void> {
    let data: unknown;

    try {
      data = await api.getConfig();
    } catch (fetchError: unknown) {
      if (fetchError instanceof ApiError && fetchError.problem.code === "config-invalid") {
        throw new ConfigValidationError(fetchError.problem.issues, { cause: fetchError });
      }

      throw fetchError;
    }

    initializeConfig(parseMisoConfig(data));
  }

  /**
   * Checks the status of the database connection.
   *
   * This function is called when the application is mounted.
   *
   * @returns {Promise<void>} A promise that resolves when the operation is complete.
   */
  async function checkDatabaseStatus(): Promise<void> {
    await api.checkDatabaseConnection();
  }

  /**
   * Initializes the application by fetching the config etc.
   *
   * This function is called when the application is mounted.
   *
   * @returns {Promise<void>} This function does not return a value.
   */
  async function initializeApp(): Promise<void> {
    isFetching.value = true;

    try {
      await checkDatabaseStatus();
      await fetchAndInitializeConfig();
    } catch (e: unknown) {
      console.error("Error initializing the app:", e);
      error.value = e instanceof Error ? e : new AppError("The app could not be started.", { cause: e });
    } finally {
      isFetching.value = false;
    }
  }

  /**
   * Registers the toast service by setting the store ref to the provided service.
   *
   * This function is called when the App.vue component is mounted since the useToast composable (which returns the
   * toast passed into the function) can only be used inside a component setup function.
   *
   * @param {ToastServiceMethods} toastService - The toast service to register.
   * @returns {void} This function does not return a value.
   */
  function registerToast(toastService: ToastServiceMethods): void {
    toast.value = toastService;
  }

  return {
    activeModal: readonly(activeModal),
    api: readonly(api),
    error: readonly(error),
    isFetching: readonly(isFetching),
    addToastMessage,
    createModalInstance,
    destroyModalInstance,
    initializeApp,
    registerToast,
  };
}
