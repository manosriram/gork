import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/inter/opsz-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/400-italic.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./styles.css";
import "./looks/index.css";
import { createApp } from "vue";
import App from "./App.vue";
import { applyTheme } from "./theme";

applyTheme();
createApp(App).mount("#root");
