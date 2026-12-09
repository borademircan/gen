// Checks every change: types, lint and tests. Runs in a Node 22 container (same Node as the Dockerfile),
// so the Jenkins agent only needs Docker and the Docker Pipeline plugin. No secrets, no paid calls.
pipeline {
  agent {
    docker {
      image 'node:22-bookworm'
      args '-e HOME=/tmp -e COREPACK_HOME=/tmp/corepack'
    }
  }
  options {
    timeout(time: 20, unit: 'MINUTES')
    disableConcurrentBuilds()
  }
  environment {
    CI = 'true'
    NEXT_TELEMETRY_DISABLED = '1'
  }
  stages {
    stage('Install') {
      steps {
        // pnpm version comes from package.json's packageManager field.
        sh 'mkdir -p /tmp/bin && corepack enable --install-directory /tmp/bin && export PATH=/tmp/bin:$PATH && pnpm install --frozen-lockfile'
      }
    }
    stage('Types') {
      steps {
        // PageProps and route types are generated, so tsc needs them first.
        sh 'export PATH=/tmp/bin:$PATH && pnpm exec next typegen && pnpm typecheck'
      }
    }
    stage('Lint') {
      steps {
        sh 'export PATH=/tmp/bin:$PATH && pnpm lint'
      }
    }
    stage('Test') {
      steps {
        sh 'export PATH=/tmp/bin:$PATH && pnpm test'
      }
    }
  }
}
