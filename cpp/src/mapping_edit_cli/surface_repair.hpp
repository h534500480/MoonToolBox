// 功能说明：在显式边界内拟合实测地表或四角插值；只追加补点，保留原有有效 XYZ。
// 本文件在主程序匿名命名空间内引入，复用其 PCD 流式读写与屏幕选区。

template <std::size_t N>
std::vector<std::array<double, N>> repair_vectors(const std::string& text, char delimiter = ';') {
    std::vector<std::array<double, N>> result;
    std::stringstream stream(text); std::string item;
    while (std::getline(stream, item, delimiter)) result.push_back(fixed<N>(item));
    return result;
}

// 功能：拒绝非凸、退化或交叉的边界，避免错误补到边界外；顶点按周向排列。
void repair_validate_polygon(const std::vector<std::array<double, 2>>& polygon) {
    if (polygon.size() < 3 || polygon.size() > 64) throw std::runtime_error("修补边界需要 3～64 个顶点");
    double sign = 0;
    for (std::size_t i = 0; i < polygon.size(); ++i) {
        const auto& a = polygon[i]; const auto& b = polygon[(i + 1) % polygon.size()];
        const auto& c = polygon[(i + 2) % polygon.size()];
        const double cross = (b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]);
        if (std::abs(cross) < 1e-9 || (sign && cross * sign < 0)) throw std::runtime_error("边界须为不交叉的凸多边形，不能有重复或共线顶点");
        sign = cross;
    }
    // 一致转向仍可能构成星形，逐边确认其他顶点位于同一内侧。
    for (std::size_t i=0; i<polygon.size(); ++i) for (const auto& p : polygon) {
        const auto& a=polygon[i]; const auto& b=polygon[(i+1)%polygon.size()];
        if (((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]))*sign < -1e-9)
            throw std::runtime_error("修补边界不能交叉");
    }
}

bool repair_solve(double matrix[3][4], std::array<double,3>& result) {
    for (int i=0; i<3; ++i) {
        int pivot=i;
        for (int j=i+1; j<3; ++j) if (std::abs(matrix[j][i])>std::abs(matrix[pivot][i])) pivot=j;
        if (std::abs(matrix[pivot][i])<1e-10) return false;
        for (int k=i; k<4; ++k) std::swap(matrix[i][k],matrix[pivot][k]);
        const double d=matrix[i][i];
        for (int k=i; k<4; ++k) matrix[i][k]/=d;
        for (int j=0; j<3; ++j) if (j!=i) {
            const double f=matrix[j][i];
            for (int k=i; k<4; ++k) matrix[j][k]-=f*matrix[i][k];
        }
    }
    for (int i=0;i<3;++i) result[i]=matrix[i][3];
    return true;
}

// 功能：确定性 RANSAC 选主平面，再用内点最小二乘；参考点已由三维邻域或兼容旧选区筛选。
std::array<double,3> repair_fit(const std::vector<Point>& points, double tolerance, double& rmse, double& ratio) {
    if (points.size()<20) throw std::runtime_error("参考地表不足 20 点，请增大邻域半径或重新选点");
    const Point origin=points.front();
    std::mt19937 rng(5170); std::uniform_int_distribution<std::size_t> pick(0,points.size()-1);
    std::array<double,3> best{}; std::size_t best_count=0;
    auto residual=[&](Point p,const std::array<double,3>& m){return std::abs(p.z-origin.z-m[0]*(p.x-origin.x)-m[1]*(p.y-origin.y)-m[2]);};
    for (int trial=0;trial<256;++trial) {
        double matrix[3][4];
        for (auto& row:matrix) { const auto p=points[pick(rng)]; row[0]=p.x-origin.x;row[1]=p.y-origin.y;row[2]=1;row[3]=p.z-origin.z; }
        std::array<double,3> model{};
        if (!repair_solve(matrix,model) || std::hypot(model[0],model[1])>3.732) continue;
        std::size_t count=0;
        for (auto p:points) if (residual(p,model)<=tolerance) ++count;
        if(count>best_count){best_count=count;best=model;}
    }
    ratio=double(best_count)/points.size();
    if(best_count<20 || ratio<.6) throw std::runtime_error("参考点没有可靠主平面（需要至少 60% 内点），请分开选择地面、坡面和踏面");
    double matrix[3][4]{};
    for(auto p:points) if(residual(p,best)<=tolerance) {
        const double v[3]={p.x-origin.x,p.y-origin.y,1}, z=p.z-origin.z;
        for(int i=0;i<3;++i){for(int j=0;j<3;++j)matrix[i][j]+=v[i]*v[j];matrix[i][3]+=v[i]*z;}
    }
    std::array<double,3> model{};
    if(!repair_solve(matrix,model) || std::hypot(model[0],model[1])>3.732) throw std::runtime_error("参考地表退化或过陡");
    double squared=0;std::size_t count=0;
    for(auto p:points)if(residual(p,model)<=tolerance){squared+=std::pow(residual(p,model),2);++count;}
    ratio=double(count)/points.size();rmse=std::sqrt(squared/std::max<std::size_t>(1,count));
    if(count<20 || ratio<.6) throw std::runtime_error("平面复核失败，请重新选择参考点");
    model[2]+=origin.z-model[0]*origin.x-model[1]*origin.y;
    return model;
}

// 功能：生成有限地表并去除已存在点附近的补点；原图地面、墙体及楼梯下层均不删除。
void repair_surface(const Args& args,const ros_tool_suite::mapping::PCDReader& reader) {
    if(args.repair_spacing<.01 || args.repair_spacing>.5 || args.repair_tolerance<.001 || args.repair_tolerance>.1 ||
       args.repair_radius<.05 || args.repair_radius>2 || (args.repair_samples.empty() && args.repair_z[0]>args.repair_z[1]))
        throw std::runtime_error("修补间距、拟合容差、邻域半径或高度范围无效");
    if(args.repair_kind!="fit" && args.repair_kind!="quad") throw std::runtime_error("未知修补方式");
    auto boundary=repair_vectors<2>(args.repair_boundary);repair_validate_polygon(boundary);
    std::vector<std::vector<std::array<double,2>>> exclusions;
    std::stringstream regions(args.repair_exclusions);std::string region;
    while(std::getline(regions,region,'|')){auto p=repair_vectors<2>(region);repair_validate_polygon(p);exclusions.push_back(p);}
    std::array<double,3> plane{};double rmse=0,ratio=0;std::size_t support=0;
    auto corners=repair_vectors<3>(args.repair_corners);
    if(args.repair_kind=="fit") {
        const auto samples=repair_vectors<3>(args.repair_samples);
        if(samples.size()>16) throw std::runtime_error("参考地表最多 16 个实测点");
        if(samples.empty() && args.polygon.size()<3) throw std::runtime_error("请先选取参考地表点");
        std::vector<Point> points;
        std::unordered_set<VoxelKey,VoxelHash> occupied;
        reader.for_each_xyz([&](float x,float y,float z){
            Point p{x,y,z};if(!std::isfinite(x)||!std::isfinite(y)||!std::isfinite(z))return;
            if(!samples.empty()) {
                const double radius2=args.repair_radius*args.repair_radius;
                const bool near_sample=std::any_of(samples.begin(),samples.end(),[&](const auto& q){
                    const double dx=x-q[0],dy=y-q[1],dz=z-q[2];return dx*dx+dy*dy+dz*dz<=radius2;
                });
                if(!near_sample)return;
            } else if(z<args.repair_z[0]||z>args.repair_z[1]||!selected(p,args))return;
            VoxelKey key{(std::int64_t)std::floor(x/.02),(std::int64_t)std::floor(y/.02),(std::int64_t)std::floor(z/.02)};
            if(occupied.insert(key).second)points.push_back(p);
            if(points.size()>200000)throw std::runtime_error("参考区域过大，请缩小邻域半径或选区");
        });
        support=points.size();plane=repair_fit(points,args.repair_tolerance,rmse,ratio);
    } else {
        if(corners.size()!=4 || boundary.size()!=4)throw std::runtime_error("四角补全需要按周向排列的四个 XYZ 顶点");
        for(std::size_t i=0;i<4;++i)if(std::hypot(corners[i][0]-boundary[i][0],corners[i][1]-boundary[i][1])>1e-6)throw std::runtime_error("四角坐标与边界不一致");
    }
    std::vector<Point> generated;
    auto add=[&](double x,double y,double z){
        for(const auto& p:exclusions)if(inside_polygon(x,y,p))return;
        if(!std::isfinite(z)||std::abs(z)>1000000)throw std::runtime_error("补点高度无效");
        generated.push_back({float(x),float(y),float(z)});
        if(generated.size()>200000)throw std::runtime_error("补点超过 20 万，请缩小边界或增大间距");
    };
    if(args.repair_kind=="quad") {
        auto distance=[&](int a,int b){double d=0;for(int k=0;k<3;++k)d+=std::pow(corners[a][k]-corners[b][k],2);return std::sqrt(d);};
        double nu=std::ceil(std::max(distance(0,1),distance(3,2))/args.repair_spacing),nv=std::ceil(std::max(distance(0,3),distance(1,2))/args.repair_spacing);
        if((nu+1)*(nv+1)>200000)throw std::runtime_error("补点预算超限");
        for(int i=0;i<=int(nu);++i)for(int j=0;j<=int(nv);++j){double u=i/nu,v=j/nv;std::array<double,3> p{};
            for(int k=0;k<3;++k)p[k]=(1-u)*(1-v)*corners[0][k]+u*(1-v)*corners[1][k]+u*v*corners[2][k]+(1-u)*v*corners[3][k];add(p[0],p[1],p[2]);}
    } else {
        double x0=INFINITY,x1=-INFINITY,y0=INFINITY,y1=-INFINITY;
        for(auto p:boundary){x0=std::min(x0,p[0]);x1=std::max(x1,p[0]);y0=std::min(y0,p[1]);y1=std::max(y1,p[1]);}
        const double nx=std::ceil((x1-x0)/args.repair_spacing),ny=std::ceil((y1-y0)/args.repair_spacing);
        if((nx+1)*(ny+1)>200000)throw std::runtime_error("补点预算超限");
        for(int i=0;i<=int(nx);++i)for(int j=0;j<=int(ny);++j){double x=x0+i*args.repair_spacing,y=y0+j*args.repair_spacing;if(inside_polygon(x,y,boundary))add(x,y,plane[0]*x+plane[1]*y+plane[2]);}
    }
    // 精细体素只用于补点去重，不改变源点；生成区域以外不建立原图索引。
    const double cell=args.repair_spacing*.4;
    auto key=[&](Point p){return VoxelKey{(std::int64_t)std::floor(p.x/cell),(std::int64_t)std::floor(p.y/cell),(std::int64_t)std::floor(p.z/cell)};};
    std::unordered_set<VoxelKey,VoxelHash> wanted,existing;
    for(auto p:generated)wanted.insert(key(p));
    std::ofstream output(args.output,std::ios::binary);if(!output)throw std::runtime_error("无法写入修补预览");
    write_header(output,0);Bounds bounds;std::size_t count=0,added=0;
    reader.for_each_xyz([&](float x,float y,float z){Point p{x,y,z};if(!std::isfinite(x)||!std::isfinite(y)||!std::isfinite(z))return;
        output.write(reinterpret_cast<const char*>(&p),sizeof(p));bounds.add(p);++count;auto k=key(p);if(wanted.count(k))existing.insert(k);});
    std::ofstream overlay(args.output+".added.bin",std::ios::binary);if(!overlay)throw std::runtime_error("无法写入补点图层");
    std::vector<Point> preview_points;
    for(auto p:generated)if(existing.insert(key(p)).second){output.write(reinterpret_cast<const char*>(&p),sizeof(p));bounds.add(p);++count;++added;
        preview_points.push_back(p);}
    const std::size_t preview_count=std::min<std::size_t>(10000,preview_points.size());
    for(std::size_t i=0;i<preview_count;++i){const Point p=preview_points[i*preview_points.size()/preview_count];overlay.write(reinterpret_cast<const char*>(&p),sizeof(p));}
    if(!output||!overlay)throw std::runtime_error("修补结果写入失败");
    output.seekp(0);write_header(output,count);output.close();overlay.close();
    std::ostringstream extra;extra<<",\"repair\":{\"added\":"<<added<<",\"support\":"<<support<<",\"inlier_ratio\":"<<ratio<<",\"rmse\":"<<rmse<<"}";
    report(count,bounds,extra.str());
}
