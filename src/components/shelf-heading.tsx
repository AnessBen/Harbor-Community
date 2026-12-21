/** @jsxImportSource @/lib/scene */
import type { ReactNode } from "react";

export function ShelfHeading({
  title,
  className,
  size,
}: {
  title: ReactNode;
  className: string;
  size: number;
}) {
  return (
    <h3 className={`truncate font-medium tracking-tight ${className}`} style={{ fontSize: size }}>
      {title}
    </h3>
  );
}
