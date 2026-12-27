export function browseErrorMessage(error) {
    const message = error?.message || "";
    if (message === "Choose a receiver first") return "Choose a receiver first.";
    if (message === "Receiver not found; refresh the receiver list") return "Receiver not found. Refresh the receiver list and try again.";
    if (message.startsWith("HEOS timeout:")) return "The receiver took too long to respond. Please try again.";
    if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "ETIMEDOUT"].includes(error?.code) || message.startsWith("HEOS connection closed:")) {
        return "Could not connect to the receiver. Check that it is on and connected to the network.";
    }
    if (message.startsWith("HEOS returned a repeated page")) return "The receiver returned an incomplete list. Please try again.";
    const heosFailure = message.match(/^HEOS \S+ failed:\s*(.*)$/);
    if (heosFailure) {
        const text = new URLSearchParams(heosFailure[1]).get("text")?.trim();
        return text ? `The receiver reported an error: ${text}. Please try again.` : "The receiver reported an error. Please try again.";
    }
    return `Could not load music. Please try again.`;
}