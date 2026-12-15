const increment = document.querySelector("#increment");
const message = document.querySelector("#status");

async function record(action) {
  increment.disabled = true;
  try {
    const [{ counter, launches }, version] = await window.__TAURI__.core.invoke("record", { action });
    const digits = String(counter);
    const output = document.querySelector("#counter");
    output.textContent = digits;
    output.classList.toggle("compact", digits.length > 3);
    document.querySelector("#version").textContent = "Version " + version;
    document.querySelector("#launches").textContent = launches;
    message.textContent = "Enregistré sur cet appareil";
    increment.disabled = false;
  } catch (error) {
    message.classList.add("error");
    message.textContent = typeof error === "string" ? error : "Compteur indisponible. Relance l’app.";
  }
}

increment.addEventListener("click", () => record("increment"));
record("open");
