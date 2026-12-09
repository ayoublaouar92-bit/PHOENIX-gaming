function isPhoneClient() {
  if (typeof window === "undefined") return false;
  const userAgent = navigator.userAgent || "";
  return Boolean(window.api?.isRemote) || /Android|iPhone|iPod|Mobile/i.test(userAgent);
}

export function installPhoneFit() {
  if (typeof document === "undefined" || !isPhoneClient()) return;

  document.documentElement.classList.add("noxus-phone");
  let viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!viewport) {
    viewport = document.createElement("meta");
    viewport.name = "viewport";
    document.head.append(viewport);
  }

  viewport.content = "width=device-width, initial-scale=1, viewport-fit=cover";
}
