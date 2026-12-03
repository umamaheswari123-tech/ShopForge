import { useEffect } from "react";

// Sets the browser tab title per page (also helps SEO / history)
export default function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | ShopForge` : "ShopForge";
  }, [title]);
}
