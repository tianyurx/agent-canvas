#!/usr/bin/env bash
# Run only in a clean disposable GitHub runner.
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
. /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:24.04:amd64
pkg=universal-agent-canvas
if command -v "$pkg"; then exit 1; fi
base=https://github.com/tianyurx/agent-canvas/releases/download/v0.42.16-ea.1
name=Agent-Canvas-0.42.16-Ubuntu-24.04-amd64
key="$PWD/docs/signing/agent-canvas-release.gpg"
echo "c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475  $key" | sha256sum -c -
get() { curl -qfsSL --retry 3 --max-time 90 --proto '=https' --proto-redir '=https' -o "$2" "$1"; }
work=$(mktemp -d)
candidate="$PWD/universal-agent-canvas_0.42.16-1_amd64.deb"
pushd "$work"
for file in "$name.zip" "$name.zip.asc" "$name.deb.asc"; do get "$base/$file" "$file"; done
echo "948ac5a39830737d1d8d0cd2b9252713d37257939a95ec95deb14fc1e82d6a22  $name.zip" | sha256sum -c -
gpgv --keyring "$key" "$name.zip.asc" "$name.zip"
unzip -q "$name.zip"
deb="$work/$name/$name.deb"
echo "f2de16e7c5f790d33d93af51d97c3a8659581e75b4ad44309ccbb3100fd2913f  $deb" | sha256sum -c -
gpgv --keyring "$key" "$name.deb.asc" "$deb"
if gpgv --keyring "$key" "$name.deb.asc" "$name.zip" 2>/dev/null; then exit 1; fi
if [[ "$TEST_CHANNEL" == true ]]; then
  get https://canvas.playrill.app/apt/agent-canvas-release.gpg public.gpg
  cmp "$key" public.gpg
  sudo install -m 644 public.gpg /etc/apt/keyrings/agent-canvas-release.gpg
  printf '%s\n' 'Package: universal-agent-canvas' 'Pin: origin "canvas.playrill.app"' 'Pin-Priority: 500' '' 'Package: *' 'Pin: origin "canvas.playrill.app"' 'Pin-Priority: -1' > agent-canvas.pref
  sudo install -m 0644 agent-canvas.pref /etc/apt/preferences.d/agent-canvas.pref
  printf '%s\n' 'deb [arch=amd64 signed-by=/etc/apt/keyrings/agent-canvas-release.gpg] https://canvas.playrill.app/apt/ noble main' | sudo tee /etc/apt/sources.list.d/agent-canvas.list
  target="$pkg=0.42.16-1"
else
  dpkg-deb -R "$deb" root
  test "$(dpkg-deb -f "$deb" Version)" = 0.42.16
  doc="root/usr/share/doc/$pkg"
  mkdir -p "$doc"
  cp "$name/LICENSE" "$doc/copyright"
  cp "$name"/{NOTICE,PRIVACY.md,notices/dependency-inventory.csv} "$doc/"
  cp -R "$name/notices/gstreamer" "$doc/"
  size=$(du -sk --apparent-size root/usr | cut -f1)
  sed -i -e 's/^Version: .*/Version: 0.42.16-1/' -e "s/^Installed-Size: .*/Installed-Size: $size/" \
    -e 's/^Maintainer: .*/Maintainer: Agent Canvas contributors <jamestianyuzhou@gmail.com>/' -e '/^ (none)$/d' root/DEBIAN/control
  printf 'Section: devel\nHomepage: https://canvas.playrill.app/\n' >>root/DEBIAN/control
  (cd root && find usr -type f -print0 | LC_ALL=C sort -z | xargs -0 md5sum > DEBIAN/md5sums)
  dpkg-deb -Zxz --root-owner-group --build root "$candidate"
  dpkg-deb -I "$candidate"
  sha256sum "$candidate"
  target="$candidate"
fi
popd
sudo apt-get update
if [[ "$TEST_CHANNEL" == true ]]; then
  apt-cache policy "$pkg"
  apt-get download "$target"
  echo "${APT_RELEASE_SHA256:?The signed channel has no published package digest yet}  $candidate" | sha256sum -c -
fi
sudo apt-get install -y --no-install-recommends xvfb xauth dbus-x11 "$deb"
test "$(dpkg-query -W -f='${Version}' "$pkg")" = 0.42.16
for scenario in upgrade fresh; do
  sudo apt-get install -y --no-install-recommends "$target"
  test "$(dpkg-query -W -f='${Version}' "$pkg")" = 0.42.16-1
  sudo dpkg --verify "$pkg" > "$work/$scenario"
  test ! -s "$work/$scenario"
  echo "a0c595b47b7f43d33010956e069314979ad4b2d61e84bc340262a8680d631bbe  /usr/bin/$pkg" | sha256sum -c -
  cmp "$work/$name/LICENSE" "/usr/share/doc/$pkg/copyright"
  dbus-run-session -- xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/portable-smoke.mjs "$(command -v "$pkg")"
  sudo dpkg --purge "$pkg"
  if command -v "$pkg"; then exit 1; fi
  echo "$scenario passed"
done
