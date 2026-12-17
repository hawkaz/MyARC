import Image from "next/image";
import lockup from "../../docs/design/system/assets/logos/myarc-lockup.svg";
import lockupReversed from "../../docs/design/system/assets/logos/myarc-lockup-reversed.svg";
import styles from "./home.module.css";

// An empty home page: it only proves the design system's tokens and fonts load.
// Text moves into message files with issue #6.
export default function HomePage() {
  return (
    <main className="ma-main">
      <div className="ma-pagehead">
        <h1 className="ma-title-1">
          <Image src={lockup} alt="MyARC" className={`${styles.logo} ${styles.logoLight}`} priority />
          <Image src={lockupReversed} alt="MyARC" className={`${styles.logo} ${styles.logoDark}`} priority />
        </h1>
      </div>
      <p>Club management for amateur radio clubs. Nothing to do here yet.</p>
    </main>
  );
}
