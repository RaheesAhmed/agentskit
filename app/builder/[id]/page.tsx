import type { Metadata } from "next";
import { Suspense } from "react";
import { Builder } from "@/components/builder/builder";

export const metadata: Metadata = { title: "Builder" };

export default function BuilderPage({ params }: PageProps<"/builder/[id]">) {
  return (
    <Suspense fallback={<div className="dot-grid h-screen bg-canvas" />}>
      {params.then(({ id }) => (
        <Builder id={id} />
      ))}
    </Suspense>
  );
}
