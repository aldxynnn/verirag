"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { who } from "@/lib/api";

export function PrivatePages({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [allowed, setAllowed] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (path === "/") return;
    let active = true;
    who()
      .then((user) => {
        if (!active) return;
        if (user.name) setAllowed(true);
        else location.replace("/?login=1");
      })
      .catch(() => {
        if (active) setOffline(true);
      });
    const sync = (e: StorageEvent) => {
      if (e.key === "verirag-login") location.replace("/");
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", restore);
    return () => {
      active = false;
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", restore);
    };
  }, [path]);
  if (path === "/" || allowed) return children;
  return (
    <div className="p-10 text-center">
      {offline ? (
        <button onClick={() => location.reload()}>Koneksi gagal. Muat ulang</button>
      ) : (
        "Memeriksa sesi…"
      )}
    </div>
  );
}
