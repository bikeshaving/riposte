#!/bin/sh
# Packages the compiled Linux binaries as .debs, for the apt repository:
#   bunx libuild compile linux-arm64 linux-x64 && scripts/deb.sh
#
# Each package is the one binary, at /usr/bin/riposte. Its only dependency is
# glibc, at the newest version the binary asks for, so apt refuses it where
# it couldn't run rather than letting it fail at start. It recommends the
# apt repository's keyring, so a key change reaches users through apt
# upgrade; a recommendation, since a .deb installed from a GitHub release
# has no apt repository to get the keyring from.
set -eu
cd "$(dirname "$0")/.."

VERSION="$(bun -e 'console.log(require("./package.json").version)')"
# A prerelease sorts before its release in apt only with a tilde: 0.1.0~rc.1.
DEB_VERSION="$(printf %s "$VERSION" | sed 's/-/~/')"
DESCRIPTION="$(bun -e 'console.log(require("./package.json").description.replace(/^An? /, "").replace(/\.$/, ""))')"

for target in linux-x64:amd64 linux-arm64:arm64; do
	dir="build/${target%%:*}"
	arch="${target##*:}"
	if [ ! -x "$dir/riposte" ]; then
		echo "skipping $arch: no $dir/riposte"
		continue
	fi
	glibc="$(readelf --dyn-syms -W "$dir/riposte" | grep -o 'GLIBC_[0-9.]*' | sed 's/GLIBC_//' | sort -V | tail -1)"
	root="build/deb-$arch"
	rm -rf "$root"
	mkdir -p "$root/DEBIAN" "$root/usr/bin"
	install -m 755 "$dir/riposte" "$root/usr/bin/riposte"
	cat > "$root/DEBIAN/control" <<EOF
Package: riposte
Version: $DEB_VERSION
Section: mail
Priority: optional
Architecture: $arch
Depends: libc6 (>= $glibc)
Recommends: bikeshaving-archive-keyring
Maintainer: Brian Kim <brian@bikeshaving.org>
Homepage: https://github.com/bikeshaving/riposte
Description: $DESCRIPTION
 Riposte reads Gmail and iCloud over IMAP and sends over SMTP, and
 draws HTML mail in the terminal, with conversations, search, writing
 in Markdown, undo, and every key rebindable.
EOF
	deb="build/riposte_${DEB_VERSION}_${arch}.deb"
	dpkg-deb --build --root-owner-group "$root" "$deb" >/dev/null
	rm -rf "$root"
	echo "packaged: $deb (libc6 >= $glibc)"
done
