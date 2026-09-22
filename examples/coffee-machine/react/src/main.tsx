import "@mantine/core/styles.css";
import "@mantine/code-highlight/styles.css";
import "highlight.js/styles/github.css";
import { createTheme, MantineProvider } from "@mantine/core";
import { CodeHighlightAdapterProvider, createHighlightJsAdapter } from "@mantine/code-highlight";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import plaintext from "highlight.js/lib/languages/plaintext";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";

hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("plaintext", plaintext);
const highlightJs = createHighlightJsAdapter(hljs);

const theme = createTheme({
  fontFamily: '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif',
  fontFamilyMonospace: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  headings: { fontFamily: '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif', fontWeight: "600" },
  primaryColor: "indigo",
  defaultRadius: "md",
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MantineProvider theme={theme}>
      <CodeHighlightAdapterProvider adapter={highlightJs}>
        <App />
      </CodeHighlightAdapterProvider>
    </MantineProvider>
  </React.StrictMode>,
);
