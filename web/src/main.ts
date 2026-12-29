import "@fontsource-variable/dm-sans";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles.css";
import { createApp } from "vue";
import App from "./App.vue";
import { applyTheme } from "./theme";

applyTheme();
createApp(App).mount("#root");
