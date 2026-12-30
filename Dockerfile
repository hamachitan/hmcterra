FROM registry.fedoraproject.org/fedora-minimal:44
WORKDIR /usr/src/app
COPY terra.repo /etc/yum.repos.d/
RUN dnf in -y --repo=terra,fedora,updates --setopt=max_parallel_downloads=20 --setopt=install_weak_deps=0 deno rpmspec
COPY . .
RUN deno ci
ENV NODE_ENV="production"
CMD [ "deno", "task", "start" ]
