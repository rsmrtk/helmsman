# Сутності Kubernetes (EKS): модель для hm

Складено з агентом kubernetes-specialist, лише зі знань, кластер не чіпали. Позначки `(unsure)` лишились з джерела.
Не перевірено живо: деталі LBC 3.x (група/версія TargetGroupBinding, Gateway API), чи TargetGroupBinding має ownerReferences,
повний набір CRD Karpenter, назва CRD для NetworkPolicy у vpc-cni.

## Головна думка

Є **два ланцюги**, і вони сусіди, а не батько й дитина.

1. **Володіння** (ownerReferences): Deployment, ReplicaSet, Pod, Container. Це дерево, воно видаляється каскадом.
2. **Трафік**: клієнт, DNS, балансувальник, Ingress, Service, EndpointSlice, Pod IP, порт контейнера. Це шлях запиту.

Вони зв'язані лише **мітками**: `Service.spec.selector` порівнюється з `Pod.metadata.labels`. Deployment про Service нічого не знає.
Тому на `get pods` усе може бути зеленим, а користувачі бачать 503. Обидва наші інциденти жили саме на цьому стику.

## Рівень 1: компоненти кластера

```
Cluster
 ├─ керує AWS (невидимі): kube-apiserver, etcd, kube-scheduler, kube-controller-manager, cloud-controller-manager
 ├─ add-on-и з AWS (за версію й здоров'я відповідаєш ти): vpc-cni, coredns, kube-proxy, ebs-csi, pod-identity-agent, metrics-server
 ├─ ставиш сам: AWS Load Balancer Controller, Karpenter/Cluster Autoscaler, external-dns, cert-manager
 └─ на кожному вузлі: kubelet, containerd, kube-proxy, aws-node (CNI)
```

| Компонент | Коли ламається |
|---|---|
| apiserver, etcd | kubectl і hm тайм-аутять, нічого не змінити; працюючі поди й трафік живуть далі |
| scheduler | нові поди Pending **без** подій FailedScheduling (тиша означає scheduler) |
| controller-manager | Deployment не робить ReplicaSet, endpoints не оновлюються, нічого не змінюється, подій нема |
| kubelet | вузол NotReady, поди Unknown, потім Terminating |
| kube-proxy | ClusterIP недоступний з цього вузла; для ALB з target-type ip не в шляху |
| vpc-cni | ContainerCreating, "failed to assign an IP", вичерпані IP підмережі |
| CoreDNS | усе різко ламається одночасно, поди зелені, "no such host" |
| LBC | новий Ingress без ADDRESS; наявний ALB працює; webhook може блокувати створення Service/Pod по всьому кластеру |

## Рівень 2: дерево володіння

```
Cluster
 ├─ Node  ──(spec.nodeName на поді)──▶ поди, що там біжать
 ├─ PV, StorageClass, CRD, ClusterRole, IngressClass, PriorityClass, webhook-конфіги
 └─ Namespace  (містить)
     ├─ Deployment ══▶ ReplicaSet (по одному на ревізію) ══▶ Pod ══ Container (init, sidecar, звичайні)
     ├─ StatefulSet ══▶ Pod (імена sts-0..N), PVC з volumeClaimTemplates (посилання, не володіння)
     ├─ DaemonSet ══▶ Pod (по одному на вузол)
     ├─ CronJob ══▶ Job ══▶ Pod
     ├─ Service ══▶ EndpointSlice        ┐
     ├─ Ingress                          ├─ ланцюг трафіку (нижче)
     ├─ TargetGroupBinding (створює LBC) ┘
     ├─ ConfigMap, Secret, ServiceAccount, PVC, HPA, PDB, NetworkPolicy, ResourceQuota, Events
```

`══▶` володіння (ownerReferences, каскадне видалення). `──▶` посилання за ім'ям чи міткою, без каскаду, може тихо повиснути.
Контейнер не є об'єктом: це лише частина spec і status пода. Helm/Argo мітки це групування, не володіння.

## Рівень 3: ланцюг трафіку (де Service, Ingress і балансувальник)

```
Клієнт
 │ (1) DNS: Route 53 / external-dns, запис = hostname з Ingress.status.loadBalancer
 ▼
ALB (поза Kubernetes, створює LBC з Ingress за IngressClass ingress.k8s.aws/alb)
 │ правила з host і path; немає збігу = 404; немає здорових цілей = 503
 ▼
Target group (type ip) + TargetGroupBinding (spec.serviceRef, targetGroupARN)
 │ LBC слідкує за EndpointSlice і реєструє IP:порт подів; ALB перевіряє health прямо на pod IP
 ▼
Ingress  (spec.rules[].http.paths[].backend.service.{name,port}; той самий namespace)
 │ зв'язок ІМЕНЕМ сервісу і портом
 ▼
Service  (selector, ports[].port і targetPort, type)
 │ зв'язок МІТКАМИ: selector проти labels подів
 ▼
EndpointSlice  (kubernetes.io/service-name, endpoints[].conditions.ready)
 │ лише поди, що збігаються за selector І Ready
 ▼
Pod IP (VPC-адреса)  ──▶  порт контейнера (containerPort лише довідка, вирішує процес)
```

**Де це відносно Deployment/ReplicaSet/Pod:** Service, Ingress і ALB стоять **поряд** з деревом володіння, не вгорі й не внизу.
Вони приєднуються до подів лише через мітки. Хто змінив мітки в шаблоні Deployment, той тихо від'єднав поди від сервісу.

Де зберігається кожне посилання, і як воно тихо ламається:

| Ланка | Зберігається в | Тихо ламається так |
|---|---|---|
| DNS, ALB | Route 53, Ingress.status | запис застарів після перестворення ALB |
| Ingress, LBC | ingressClassName, annotations | немає класу: немає ADDRESS; немає тегів підмереж: немає ALB |
| Ingress, Service | backend.service.name/port | помилка в імені чи порту: 404 або 503 |
| LBC, target group | TargetGroupBinding, AWS | неправильний health path, SG, мертвий ARN: 503 або 502 |
| Service, поди | selector проти labels | **selector не збігається: нуль endpoints** (наш case 2) |
| Service, контейнер | targetPort проти порту процесу | endpoints є, але connection refused |
| Readiness | readinessProbe, readinessGates | поди живі, endpoints нема ready |

## Рівень 4: залежності пода (посилання)

ConfigMap і Secret (відсутній ключ: `CreateContainerConfigError`; неправильне значення: зелено), ServiceAccount з IAM-роллю
(EKS Pod Identity, асоціація живе в AWS, не в Kubernetes; зелено, але в логах AccessDenied), PVC, PV, StorageClass, EBS (одна зона,
Multi-Attach), NetworkPolicy (без подій), PDB (блокує drain), HPA (керує replicas, бореться з ручним scale), ResourceQuota (нові поди
просто не з'являються, нічого Pending), Node (taints, affinity), Events (живуть близько години).

## Де живе інцидент (що бачить користувач і що бачить оператор)

| Рівень | Користувач | `get pods` | Дивитись |
|---|---|---|---|
| scaled to 0 | 503 | порожньо | spec.replicas, HPA min, хто змінив |
| Service selector | 503 | **усе зелене** | selector проти labels, EndpointSlice |
| Ingress backend | 404 або 503 | **зелене** | backend.service.name/port, ADDRESS |
| readiness | 503, reset | READY 0/1 | Ready condition, readinessProbe |
| ALB target group | 503 або 502 | **зелене** | TargetGroupBinding, DescribeTargetHealth |
| CrashLoop, OOM, ImagePull | помилки | **червоне** | containerStatuses, logs --previous |
| вузол NotReady | часткова поломка | Unknown, Evicted | conditions, taints |
| PVC Pending | сервіс впав після reschedule | Pending | phase, події, AZ тома |
| HPA | повільно під навантаженням | зелене, репліки не ростуть | HPA conditions, metrics-server |
| rollout | стара версія або менше місткості | суміш старих і нових | Progressing, ProgressDeadlineExceeded |
| CoreDNS | усе одразу | app зелений | coredns, kube-dns endpoints |
| NetworkPolicy | тайм-аути | **зелене** | policies на под, подій нема |
| квота | не масштабується | **нічого нового** | події ReplicaSet, ResourceQuota |
| Secret/ConfigMap | 5xx | відсутній ключ: червоне | події пода, імена ключів |
| IAM, Pod Identity | функція не працює | **зелене** | SA, асоціація, AccessDenied у логах |
| сертифікат | TLS-помилка | **зелене** | ACM NotAfter, cert-manager |

**Висновок:** щонайменше половина рядків на `get pods` зелена. Стан пода необхідний, але не достатній, трафік треба перевіряти окремо.

## Як це стає навігацією hm (без команд-режимів)

Принцип: кожен об'єкт це вузол графа; сторінка показує один вид об'єкта, а зв'язки стають **клавішами переходу**. Два ланцюги,
спільні вузли Pod і Service.

Сторінки (необхідні): Triage, Nodes, Namespaces, Workloads (Deployment, StatefulSet, DaemonSet, Job, CronJob в одному списку),
Pods, Pod detail (контейнери, події, блок "залежить від"), Services (з лічильником endpoints ready/total), **Service trace**,
Ingresses (з розв'язанням кожного backend), Load balancer (AWS API, необов'язково), Storage, Events, Config refs, Autoscaling.

Зв'язки як переходи: owner/owns (вгору/вниз по володінню), selects/selected-by (Service ↔ поди), routes-to/routed-from
(Ingress ↔ Service ↔ EndpointSlice), lb (Ingress, Service → ALB і цілі), mounts/uses, scheduled-on (Pod ↔ Node), scales (HPA ↔
workload), events. **Одна клавіша відкриває меню зв'язків вибраного об'єкта**, прямі літери лише для 4-5 найчастіших.

Найважливіша сторінка, **Service trace**: один лінійний рядок
`[DNS] › [ALB] › [Ingress host/path] › [Service:port] › [slices n ready/m] › [поди] › [targetPort]`, де **перша зламана ланка
підсвічена червоним з причиною** ("selector matches 0 pods", "backend port not found", "0 ready", "TG 0 healthy").

Правила: прапорці "зелене, але зламане" прямо в списках (Service без endpoints, Ingress з нерозв'язаним backend, replicas 0,
HPA ScalingActive=False); зворотні зв'язки (selected-by, routed-from) потребують клієнтського індексу з watch на Services, Ingresses,
Pods, бо API не вміє зворотних запитів; завжди показувати namespace.

Порядок побудови: (1) Pods з owner/owns і events, (2) Services з лічильниками і selects/selected-by, (3) Ingress з розв'язанням
і routed-from, (4) Service trace з ALB, (5) Nodes, Storage, HPA, (6) Triage з усіма детекторами.

## Спірне (рішення за власником hm)

Агент радив **не** тримати в hm редагування, shell і port-forward (hm як читання). Власник хоче виправляти інциденти з hm,
тому захищені дії (scale, restart, undo, fix selector) лишаються через guard. Пропуск: повний CRD-браузер, RBAC-explorer, графічна
візуалізація, окремі сторінки ReplicaSet, Endpoints, ControllerRevision, Lease, симулятор NetworkPolicy, service mesh.
