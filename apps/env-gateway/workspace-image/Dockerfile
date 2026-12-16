# Images for RelayDock project environments.
#   workspace (default): Node, Python, git, build tools.
#   mobile: workspace + Node 24, JDK 21, Android SDK, Capacitor/Expo CLIs, for building Android and iOS apps.
# Build on the VPS: docker build --target workspace -t relaydock/workspace:latest apps/env-gateway/workspace-image
#                   docker build --target mobile -t relaydock/workspace-mobile:latest apps/env-gateway/workspace-image

FROM node:22-bookworm-slim AS base

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git openssh-client build-essential python3 python3-pip python3-venv \
      jq ripgrep less procps unzip xz-utils findutils coreutils \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable \
    && mkdir -p /workspace && chown 1000:1000 /workspace

# The base image already has user `node` with uid/gid 1000; environments run as 1000:1000.
ENV HOME=/workspace NPM_CONFIG_PREFIX=/workspace/.npm-global PATH=/workspace/.npm-global/bin:$PATH
USER 1000:1000
WORKDIR /workspace
CMD ["sleep", "infinity"]

# ---------------------------------------------------------------------------------------------------------------
FROM eclipse-temurin:21-jdk AS jdk
FROM node:24-bookworm-slim AS node24

FROM base AS mobile
USER root
# Node 24 (Capacitor 9 needs it) replaces Node 22; JDK 21 for Gradle / Android Gradle Plugin.
RUN rm -rf /usr/local/lib/node_modules /usr/local/include/node /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=node24 /usr/local/ /usr/local/
COPY --from=jdk /opt/java/openjdk /opt/java/openjdk
ARG ANDROID_CMDLINE_TOOLS=13114758
ENV JAVA_HOME=/opt/java/openjdk ANDROID_HOME=/opt/android-sdk ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_USER_HOME=/workspace/.gradle
ENV PATH=/workspace/.npm-global/bin:$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH
RUN corepack enable \
    && mkdir -p $ANDROID_HOME/cmdline-tools \
    && curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_CMDLINE_TOOLS}_latest.zip \
    && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
    && rm /tmp/tools.zip \
    && (yes | sdkmanager --licenses >/dev/null) \
    && sdkmanager --install "platform-tools" "platforms;android-36" "platforms;android-37.0" "build-tools;36.0.0" "build-tools;37.0.0" >/dev/null \
    && chown -R 1000:1000 $ANDROID_HOME
RUN npm install -g --prefix /usr/local --cache /tmp/npm-cache @capacitor/cli eas-cli && rm -rf /tmp/npm-cache
COPY MOBILE.md /opt/relaydock/MOBILE.md
# Login shells (bash -l) reset PATH: keep the Android/Java tools on it there too.
RUN printf 'export JAVA_HOME=%s ANDROID_HOME=%s ANDROID_SDK_ROOT=%s\nexport PATH="%s"\n' "$JAVA_HOME" "$ANDROID_HOME" "$ANDROID_HOME" "$PATH" > /etc/profile.d/relaydock-mobile.sh
USER 1000:1000

# ---------------------------------------------------------------------------------------------------------------
# Last stage = what a plain `docker build` (no --target) produces: the default workspace image.
FROM base AS workspace
