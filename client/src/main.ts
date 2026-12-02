import { createApp } from "vue";
import ConfirmationService from "primevue/confirmationservice";
import PrimeVue from "primevue/config";
import Aura from "@primevue/themes/aura";
import Tooltip from "primevue/tooltip";
import DialogService from "primevue/dialogservice";
import ToastService from "primevue/toastservice";
import App from "./App.vue";
import router from "./router.ts";
import { contenteditable } from "./directives/contenteditable";
import { installErrorHandlers } from "./errorHandlers";
import "../src/styles/properties-table.css";
import "../src/styles/style.css";
import "../src/editors/text/src/styles/editor.css";
import "../src/styles/editor-layout.css";
import "../src/styles/variables.css";

const app = createApp(App);

app
  .use(router)
  .use(PrimeVue, {
    theme: {
      preset: Aura,
    },
  })
  .use(DialogService)
  .use(ConfirmationService)
  .use(ToastService);

app.directive("tooltip", Tooltip);
app.directive("contenteditable", contenteditable);

installErrorHandlers(app);

app.mount("#app");
