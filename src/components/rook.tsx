/** The site's piece: a rook, white or black (also marks which colour Valters plays). */
export function Rook({
  tone = "white",
  className,
}: {
  tone?: "white" | "black";
  className?: string;
}) {
  return <img src={tone === "black" ? "/pieces/bR.svg" : "/pieces/wR.svg"} alt="" className={className} />;
}
