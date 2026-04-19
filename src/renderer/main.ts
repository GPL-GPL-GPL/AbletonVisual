import { App } from "./app/App";
import "./styles/app.css";

const root = document.getElementById("app");

if (!root) {
  throw new Error("Expected #app root");
}

const app = new App(root);
void app.start();
