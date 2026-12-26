# 完整目录树

仓库：`demo-app`  
结构：当前仓库  
排除：`.git`、`node_modules`、`.better-tree.json`、`dist`、`build`、`coverage`、`.next`、`.cache`、`__pycache__`、`.venv`、`out`

```text
demo-app/
├── src/  — 应用源码
│   ├── components/  — 界面组件
│   │   ├── Button.tsx  — 通用按钮
│   │   └── LoginForm.tsx  — 登录表单与输入校验
│   ├── features/  — 按业务划分的功能模块
│   │   └── profile/  — 个人资料管理
│   │       └── ProfilePage.tsx  — 查看和编辑个人资料
│   ├── hooks/  — 状态管理与交互逻辑
│   │   ├── useAuth.ts  — 管理登录状态和令牌刷新
│   │   └── useTheme.ts  — 切换界面主题
│   └── App.tsx  — 根据登录状态切换页面
├── tests/  — 用户操作流程测试
│   └── login.test.tsx  — 验证登录、错误提示和退出流程
├── package.json  — 依赖与开发脚本
└── README.md  — 安装步骤与本地运行方法
```
