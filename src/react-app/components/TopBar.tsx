import ArsenalIcon from "./arsenal/ArsenalIcon";
import {
  useEffect,
  useRef,
  useState,
} from "react";

import "./TopBar.css";

import logo from "../assets/discordinylogo.png";
import discordIcon from "../assets/discord_icon.png";

type User = {
  id: number;
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
};

export default function TopBar() {
  const [user, setUser] =
    useState<User | null>(null);
  const [betaAdmin, setBetaAdmin] = useState(false);
  const isBetaHost = window.location.hostname.startsWith("beta.");

  const [
    mobileMenuOpen,
    setMobileMenuOpen,
  ] = useState(false);

  const [
    accountMenuOpen,
    setAccountMenuOpen,
  ] = useState(false);

  /*
   * Desktop dropdown state.
   */
  const [
    arsenalMenuOpen,
    setArsenalMenuOpen,
  ] = useState(false);

  const [
    newsMenuOpen,
    setNewsMenuOpen,
  ] = useState(false);

  /*
   * Mobile dropdown state.
   *
   * Keep this separate from the desktop
   * dropdowns so touch interactions cannot
   * interfere with the desktop menu state.
   */
  const [
    mobileArsenalOpen,
    setMobileArsenalOpen,
  ] = useState(false);

  const [
    mobileNewsOpen,
    setMobileNewsOpen,
  ] = useState(false);

  const arsenalRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  const newsRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  /*
   * Load authenticated Discord user.
   */
  useEffect(() => {
    async function loadUser() {
      try {
        const response =
          await fetch(
            "/api/auth/me",
            {
              credentials:
                "include",
            },
          );

        if (!response.ok) {
          setUser(null);
          return;
        }

        const data =
          await response.json();

        if (data.authenticated) {
          setUser(data.user);
          if (isBetaHost) {
            const status = await fetch("/api/beta/status", { credentials: "include" }).then(r => r.ok ? r.json() : null).catch(() => null);
            setBetaAdmin(status?.isAdmin === true);
          }
        } else {
          setUser(null);
        }
      } catch (error) {
        console.error(
          "Failed to load authenticated user:",
          error,
        );

        setUser(null);
      }
    }

    void loadUser();
  }, []);

  /*
   * Desktop dropdown outside-click handling.
   */
  useEffect(() => {
    function handleOutsideClick(
      event: MouseEvent,
    ) {
      const target =
        event.target as Node;

      if (
        arsenalRef.current &&
        !arsenalRef.current.contains(
          target,
        )
      ) {
        setArsenalMenuOpen(
          false,
        );
      }

      if (
        newsRef.current &&
        !newsRef.current.contains(
          target,
        )
      ) {
        setNewsMenuOpen(
          false,
        );
      }
    }

    document.addEventListener(
      "mousedown",
      handleOutsideClick,
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handleOutsideClick,
      );
    };
  }, []);

  function goTo(
    path: string,
  ) {
    setArsenalMenuOpen(false);
    setNewsMenuOpen(false);

    setMobileArsenalOpen(false);
    setMobileNewsOpen(false);
    setMobileMenuOpen(false);

    window.location.href =
      path;
  }

  function goToProfile() {
    goTo(
      "/profile",
    );
  }

  function closeMobileMenu() {
    setMobileMenuOpen(false);
    setMobileArsenalOpen(false);
    setMobileNewsOpen(false);
  }

  function handleAccountClick() {
    if (!user) {
      window.location.href =
        "/api/auth/login";

      return;
    }

    setAccountMenuOpen(
      !accountMenuOpen,
    );

    setMobileMenuOpen(false);
    setMobileArsenalOpen(false);
    setMobileNewsOpen(false);

    setArsenalMenuOpen(false);
    setNewsMenuOpen(false);
  }

  function handleLogout() {
    window.location.href =
      "/api/auth/logout";
  }

  function getAvatarUrl() {
    if (!user?.avatar) {
      return discordIcon;
    }

    return `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=128`;
  }

  const displayName =
    user?.global_name ||
    user?.username ||
    "Account";

  return (
    <header className="top-bar">
      <div className="top-bar-left">
        <button
          className="logo-button"
          type="button"
          aria-label="Go to homepage"
          onClick={() =>
            goTo("/")
          }
        >
          <img
            src={logo}
            alt="Discordiny"
            className="discordiny-logo"
          />
        </button>

        {/* =========================
            DESKTOP NAVIGATION
        ========================== */}

        <nav className="main-navigation">
          <button
            type="button"
            onClick={
              goToProfile
            }
          >
            Profile
          </button>

          {/* Arsenal */}

          <div
            ref={
              arsenalRef
            }
            className="topbar-dropdown"
            onMouseEnter={() => {
              setArsenalMenuOpen(
                true,
              );

              setNewsMenuOpen(
                false,
              );
            }}
            onMouseLeave={() => {
              setArsenalMenuOpen(
                false,
              );
            }}
          >
            <button
              type="button"
              className="topbar-dropdown-trigger"
              aria-haspopup="menu"
              aria-expanded={
                arsenalMenuOpen
              }
              onClick={() => {
                setArsenalMenuOpen(
                  !arsenalMenuOpen,
                );

                setNewsMenuOpen(
                  false,
                );
              }}
            >
              <span>
                Arsenal
              </span>

              <span
                className={`topbar-dropdown-arrow ${
                  arsenalMenuOpen
                    ? "open"
                    : ""
                }`}
              >
                ▼
              </span>
            </button>

            {arsenalMenuOpen && (
              <div
                className="topbar-dropdown-menu"
                role="menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="arsenal-nav-item"
                  onClick={() =>
                    goTo(
                      "/vault",
                    )
                  }
                >
                  Vault <ArsenalIcon kind="weapon" size="nav"/>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="arsenal-nav-item"
                  onClick={() =>
                    goTo(
                      "/armory",
                    )
                  }
                >
                  Armory <ArsenalIcon kind="armor" size="nav"/>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="arsenal-nav-item"
                  onClick={() =>
                    goTo(
                      "/artifacts",
                    )
                  }
                >
                  Artifacts <ArsenalIcon kind="artifact" size="nav"/>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              goTo(
                "/activities",
              )
            }
          >
            Activities
          </button>

          <button
            type="button"
          >
            Triumphs
          </button>

          <button
            type="button"
            onClick={() =>
              goTo(
                "/events",
              )
            }
          >
            Events
          </button>

          {/* NEWS */}

          <div
            ref={
              newsRef
            }
            className="topbar-dropdown"
            onMouseEnter={() => {
              setNewsMenuOpen(
                true,
              );

              setArsenalMenuOpen(
                false,
              );
            }}
            onMouseLeave={() => {
              setNewsMenuOpen(
                false,
              );
            }}
          >
            <button
              type="button"
              className="topbar-dropdown-trigger"
              aria-haspopup="menu"
              aria-expanded={
                newsMenuOpen
              }
              onClick={() => {
                setNewsMenuOpen(
                  !newsMenuOpen,
                );

                setArsenalMenuOpen(
                  false,
                );
              }}
            >
              <span>
                NEWS
              </span>

              <span
                className={`topbar-dropdown-arrow ${
                  newsMenuOpen
                    ? "open"
                    : ""
                }`}
              >
                ▼
              </span>
            </button>

            {newsMenuOpen && (
              <div
                className="topbar-dropdown-menu"
                role="menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    goTo(
                      "/articles",
                    )
                  }
                >
                  Articles
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    goTo(
                      "/patchnotes",
                    )
                  }
                >
                  Patchnotes
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    goTo(
                      "/about",
                    )
                  }
                >
                  About
                </button>
              </div>
            )}
          </div>
        </nav>
      </div>

      {/* =========================
          MOBILE NAVIGATION
      ========================== */}

      <div className="mobile-navigation">
        <button
          className="mobile-navigation-button"
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={
            mobileMenuOpen
          }
          onClick={() => {
            const nextOpen =
              !mobileMenuOpen;

            setMobileMenuOpen(
              nextOpen,
            );

            setAccountMenuOpen(
              false,
            );

            /*
             * Reset submenus whenever the
             * entire mobile menu closes.
             */
            if (!nextOpen) {
              setMobileArsenalOpen(
                false,
              );

              setMobileNewsOpen(
                false,
              );
            }
          }}
        >
          <span>
            Menu
          </span>

          <span
            className={`mobile-navigation-arrow ${
              mobileMenuOpen
                ? "open"
                : ""
            }`}
          >
            ▼
          </span>
        </button>

        {mobileMenuOpen && (
          <nav className="mobile-navigation-menu">
            <a
              href="/profile"
              className="mobile-navigation-link"
              onClick={
                closeMobileMenu
              }
            >
              Profile
            </a>

            {/* Mobile Arsenal */}

            <button
              type="button"
              className="mobile-submenu-trigger"
              aria-expanded={
                mobileArsenalOpen
              }
              onClick={() => {
                setMobileArsenalOpen(
                  !mobileArsenalOpen,
                );

                setMobileNewsOpen(
                  false,
                );
              }}
            >
              <span>
                Arsenal
              </span>

              <span
                className={`mobile-submenu-arrow ${
                  mobileArsenalOpen
                    ? "open"
                    : ""
                }`}
              >
                ▼
              </span>
            </button>

            {mobileArsenalOpen && (
              <div className="mobile-submenu">
                <a
                  href="/vault"
                  className="arsenal-nav-item"
                  onClick={
                    closeMobileMenu
                  }
                >
                  Vault <ArsenalIcon kind="weapon" size="nav"/>
                </a>

                <a
                  href="/armory"
                  className="arsenal-nav-item"
                  onClick={
                    closeMobileMenu
                  }
                >
                  Armory <ArsenalIcon kind="armor" size="nav"/>
                </a>

                <a
                  href="/artifacts"
                  className="arsenal-nav-item"
                  onClick={
                    closeMobileMenu
                  }
                >
                  Artifacts <ArsenalIcon kind="artifact" size="nav"/>
                </a>
              </div>
            )}

            <a
              href="/activities"
              className="mobile-navigation-link"
              onClick={
                closeMobileMenu
              }
            >
              Activities
            </a>

            <button
              type="button"
              onClick={
                closeMobileMenu
              }
            >
              Triumphs
            </button>

            <a
              href="/events"
              className="mobile-navigation-link"
              onClick={
                closeMobileMenu
              }
            >
              Events
            </a>

            {/* Mobile NEWS */}

            <button
              type="button"
              className="mobile-submenu-trigger"
              aria-expanded={
                mobileNewsOpen
              }
              onClick={() => {
                setMobileNewsOpen(
                  !mobileNewsOpen,
                );

                setMobileArsenalOpen(
                  false,
                );
              }}
            >
              <span>
                NEWS
              </span>

              <span
                className={`mobile-submenu-arrow ${
                  mobileNewsOpen
                    ? "open"
                    : ""
                }`}
              >
                ▼
              </span>
            </button>

            {mobileNewsOpen && (
              <div className="mobile-submenu">
                <a
                  href="/articles"
                  onClick={
                    closeMobileMenu
                  }
                >
                  Articles
                </a>

                <a
                  href="/patchnotes"
                  onClick={
                    closeMobileMenu
                  }
                >
                  Patchnotes
                </a>

                <a
                  href="/about"
                  onClick={
                    closeMobileMenu
                  }
                >
                  About
                </a>
              </div>
            )}
          </nav>
        )}
      </div>

      {/* =========================
          ACCOUNT
      ========================== */}

      <div className="account-container">
        <button
          className="account-button"
          type="button"
          onClick={
            handleAccountClick
          }
        >
          <img
            src={
              getAvatarUrl()
            }
            alt={
              user
                ? `${displayName}'s Discord avatar`
                : "Discord account"
            }
          />

          <span>
            {user
              ? displayName
              : "Account"}
          </span>
        </button>

        {user &&
          accountMenuOpen && (
            <div className="account-menu">
              <div className="account-menu-user">
                <img
                  src={
                    getAvatarUrl()
                  }
                  alt=""
                />

                <div>
                  <strong>
                    {
                      displayName
                    }
                  </strong>

                  <span>
                    @{user.username}
                  </span>
                </div>
              </div>

              <div className="account-menu-divider" />

              <button
                type="button"
                className="account-menu-profile"
                onClick={() => {
                  setAccountMenuOpen(
                    false,
                  );

                  goTo("/account");
                }}
              >
                Account
              </button>

              {(isBetaHost ? betaAdmin : user.id === 1) && (
                <button type="button" className="account-menu-profile" onClick={() => {
                  setAccountMenuOpen(false);
                  goTo("/command/8b6f9e2c4a71d05f3b8c92a6e14d7f0c");
                }}>Admin Panel</button>
              )}

              <button
                type="button"
                className="account-menu-logout"
                onClick={
                  handleLogout
                }
              >
                Log Out
              </button>
            </div>
          )}
      </div>
    </header>
  );
}
