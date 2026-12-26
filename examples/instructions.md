# 目录重构指令

仓库：`demo-app`

## 重构目标

请把登录表单和登录状态管理移到同一个认证模块，保留现有登录和退出流程。

## 迁移清单

- 新建目录 `src/features/auth` — `用户认证`
- 移动 `src/components/LoginForm.tsx` → `src/features/auth/LoginForm.tsx` — `登录表单与输入校验`
- 移动 `src/hooks/useAuth.ts` → `src/features/auth/useAuth.ts` — `管理登录状态和令牌刷新`

## 预演目标结构（仅变更及其上级目录）

```text
demo-app/
└── src/  — 应用源码
    └── features/  — 按业务划分的功能模块
        └── auth/  — 用户认证
            ├── LoginForm.tsx  — 登录表单与输入校验
            └── useAuth.ts  — 管理登录状态和令牌刷新
```

## 执行要求

- 更新应用和测试中的导入路径，通用按钮和主题切换逻辑留在原处。
- 运行类型检查和登录测试，确认表单校验、错误提示与退出登录仍然正常。

以仓库根目录为基准，按原始路径与最终路径执行。目录中的例外项按各自去向处理。请勿覆盖已有文件，遇到路径冲突先停止并报告。

实际迁移后，同步更新 `.better-tree.json` 中对应的路径并保留已有说明。
