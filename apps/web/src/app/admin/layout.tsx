"use client";

import React from "react";
import { AdminRealtimeProvider } from "@/components/AdminRealtimeProvider";

export default function AdminSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AdminRealtimeProvider>{children}</AdminRealtimeProvider>;
}
