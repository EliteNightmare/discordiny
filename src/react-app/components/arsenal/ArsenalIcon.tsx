import { getUiIcon } from "../../lib/uiIcons";
import "./ArsenalIcon.css";

type Props = {
  kind: "weapon" | "armor" | "artifact";
  size?: "nav" | "page" | "subpage";
  className?: string;
};

export default function ArsenalIcon({ kind, size = "page", className = "" }: Props) {
  return <img className={`arsenal-icon arsenal-icon--${size} ${className}`.trim()}
    src={getUiIcon(`general/${kind}.png`)} alt="" aria-hidden="true" />;
}
