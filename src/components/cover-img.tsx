import type { ComponentType, ImgHTMLAttributes } from "react";
import { useProxiedImageSrc } from "@/lib/remote-image-proxy";

type ImageProps = ImgHTMLAttributes<HTMLImageElement>;
export function CoverImg({
  src,
  as: Image = "img",
  ...rest
}: ImageProps & { as?: "img" | ComponentType<ImageProps> }) {
  const resolved = useProxiedImageSrc(src);
  return <Image {...rest} src={resolved} />;
}
